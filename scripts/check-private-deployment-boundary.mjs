// Disposable provider test only. Never targets a routed Worker or a real submission.
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFile, mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { resolve } from 'node:path';
import { spawnSync } from 'node:child_process';
import { setTimeout as sleep } from 'node:timers/promises';

const account = process.env.CLOUDFLARE_ACCOUNT_ID;
const token = process.env.CLOUDFLARE_API_TOKEN;
assert.match(account ?? '', /^[a-f0-9]{32}$/);
assert.ok(token, 'Missing existing deploy access');
const worker = 'gita-rehearsal-' + randomUUID();
const prefix = 'https://api.cloudflare.com/client/v4/accounts/' + account + '/workers/scripts/' + worker;
const root = await mkdtemp(resolve(tmpdir(), 'diary-worker-switch-'));
const cf = resolve('node_modules/.bin/cf');
const assets = resolve(root, 'public');
const config = resolve(root, 'cloudflare.config.ts');
let uploadAttempted = false;
let deployed = false;
let phase = 'setup';

async function provider(suffix, method = 'GET', body, allowed = []) {
  const response = await fetch(prefix + suffix, {
    method,
    headers: {
      Authorization: 'Bearer ' + token,
      ...(body ? { 'Content-Type': 'application/json' } : {}),
    },
    ...(body ? { body: JSON.stringify(body) } : {}),
    redirect: 'error',
    signal: AbortSignal.timeout(18000),
  });
  if (allowed.includes(response.status)) return response.status;
  if (response.status === 204) return null;
  const data = await response.json();
  assert.ok(response.ok && data.success, phase + ': Cloudflare HTTP ' + response.status);
  return data.result;
}
function invoke(...args) {
  const result = spawnSync(cf, args, {
    cwd: root, encoding: 'utf8', timeout: 90000,
    env: { ...process.env, CI: '1' },
  });
  if (result.status !== 0) {
    const details = (result.stderr ?? '') + (result.stdout ?? '');
    const status = details.match(/\b(?:400|401|403|404|409|429|500|503)\b/)?.[0];
    throw new Error(phase + ': CLI failed' + (status ? ' with HTTP ' + status : ''));
  }
}
async function ensureClosed() {
  const state = await provider('/subdomain');
  assert.equal(state.enabled, false, 'Default URL must be off');
  assert.equal(state.previews_enabled, false, 'Version URLs must be off');
}
async function deployments() {
  const data = await provider('/deployments');
  assert.ok(Array.isArray(data.deployments));
  return data.deployments.sort((a, b) => Date.parse(b.created_on) - Date.parse(a.created_on));
}
function version(row) {
  assert.equal(row.versions.length, 1);
  assert.equal(row.versions[0].percentage, 100);
  return row.versions[0].version_id;
}
async function activeIs(want) {
  for (let attempt = 0; attempt < 5; attempt++) {
    const rows = await deployments();
    if (rows[0] && version(rows[0]) === want) return rows[0];
    if (attempt < 4) await sleep(900);
  }
  throw new Error(phase + ': active provider version did not match');
}
async function asset(label) {
  assert.match(label, /^[a-z-]+$/);
  await writeFile(resolve(assets, 'index.html'), '<!doctype html><p>Disposable synthetic version: ' + label + '</p>');
}
async function stage(label) {
  await ensureClosed();
  await asset(label);
  const annotation = 'diary-rehearsal-' + label + '-' + randomUUID();
  invoke('workers', 'versions', 'create', './public', '--message', annotation);
  await ensureClosed();
  const matches = (await provider('/versions')).items?.filter(x => x.annotations?.['workers/message'] === annotation);
  assert.equal(matches?.length, 1);
  return { id: matches[0].id, annotation };
}
async function promote(id) {
  return provider('/deployments', 'POST', { strategy: 'percentage', versions: [{ version_id: id, percentage: 100 }] });
}
try {
  await mkdir(assets);
  const source = 'export default { worker: { name: ' + JSON.stringify(worker) +
    ', compatibilityDate: "2026-12-01", workersDev: false, previewUrls: false } };\n';
  await writeFile(config, source);
  assert.equal(await readFile(config, 'utf8'), source);
  await asset('baseline');
  phase = 'check fresh target';
  assert.equal(await provider('/subdomain', 'GET', undefined, [404]), 404);
  phase = 'provision isolated Worker';
  uploadAttempted = true;
  invoke('deploy', './public');
  deployed = true;
  await ensureClosed();
  const baseline = (await deployments())[0];
  const old = version(baseline);

  phase = 'known revocation before promotion';
  const revoked = await stage('revoked');
  let decision = { version: revoked.id, status: 'Ready' };
  decision = { ...decision, status: 'Withdrawn' };
  const countBefore = (await deployments()).length;
  if (decision.status === 'Ready' && decision.version === revoked.id) await promote(revoked.id);
  assert.equal((await activeIs(old)).id, baseline.id);
  assert.equal((await deployments()).length, countBefore);
  console.log('PASS: early revocation leaves the isolated baseline active');

  phase = 'late revocation boundary';
  const approvedAtRead = { version: revoked.id, status: 'Ready' };
  assert.equal(approvedAtRead.status, 'Ready');
  assert.equal(approvedAtRead.version, revoked.id);
  await activeIs(old);
  // Deterministic fault injection after the final read, before the exact provider request.
  assert.equal(decision.status, 'Withdrawn');
  await promote(revoked.id);
  await activeIs(revoked.id);
  console.log('BLOCKED: the Cloudflare version switch accepted a candidate after late revocation');
  await promote(old);
  await activeIs(old);

  phase = 'lost confirmation recovery';
  const accepted = await stage('accepted');
  const manifest = Object.freeze({
    version: accepted.id, annotation: accepted.annotation, url: 'https://sandbox.invalid/entry/receipt/',
  });
  await promote(accepted.id);
  const prior = await activeIs(accepted.id);
  assert.ok(prior.id && Number.isFinite(Date.parse(prior.created_on)));
  const countAfter = (await deployments()).length;
  // Simulate that the external confirmation was never written. Recovery reads only.
  let receipt = null;
  const found = await activeIs(manifest.version);
  const staged = (await provider('/versions/' + manifest.version));
  assert.equal(staged.id, manifest.version);
  assert.equal(staged.annotations?.['workers/message'], manifest.annotation);
  assert.equal(found.id, prior.id);
  assert.equal(found.created_on, prior.created_on);
  receipt ??= { url: manifest.url, publishedAt: found.created_on, deployment: found.id };
  assert.equal(receipt.url, manifest.url);
  assert.equal(receipt.publishedAt, prior.created_on);
  assert.equal(receipt.deployment, prior.id);
  assert.equal((await deployments()).length, countAfter);
  await ensureClosed();
  console.log('PASS: recovery reads exact active deployment and original time without a second deploy');
} catch (error) {
  console.error('Rehearsal failed at ' + phase + ': ' + error.message);
  process.exitCode = 1;
} finally {
  if (uploadAttempted) {
    try {
      phase = 'cleanup disposable Worker';
      const state = await provider('/subdomain', 'GET', undefined, [404]);
      if (deployed || state !== 404) {
        await provider('', 'DELETE', undefined, [404]);
        assert.equal(await provider('/subdomain', 'GET', undefined, [404]), 404);
        console.log('PASS: disposable Worker removed');
      }
    } catch (error) {
      console.error('Isolated Worker cleanup needs inspection: ' + worker + '; ' + error.message);
      process.exitCode = 1;
    }
  }
  await rm(root, { recursive: true, force: true });
}

