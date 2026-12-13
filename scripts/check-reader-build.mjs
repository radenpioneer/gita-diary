import assert from 'node:assert/strict';
import { randomBytes, randomUUID } from 'node:crypto';
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { access, mkdir, readFile, rm, rmdir, unlink, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { createServer } from 'node:http';

const root = process.cwd();
const fixtureDirectory = path.join(root, '.local');
const fixturePath = path.join(fixtureDirectory, 'entries.json');
const output = path.join(root, '.cloudflare/output/v1/workers/default/assets');
const cloudflareDirectory = path.join(root, '.cloudflare');
let fixtureCreated = false;
let cloudflareOwned = false;
const runId = randomUUID();
const titledId = randomBytes(16).toString('hex');
const untitledId = randomBytes(16).toString('hex');
const titledTitle = `Temporary ${runId}`;
const titledContent = `Synthetic entry ${runId}.`;
const untitledContent = `Untitled entry ${runId}.`;
const fixtureEntries = [
  { id: titledId, title: titledTitle, content: titledContent, publishedAt: '2026-12-12T08:30:00+07:00' },
  { id: untitledId, content: untitledContent, publishedAt: '2026-12-12T10:45:00+07:00' },
];

async function build(useLocalFixtures = false, extraEnv = {}) {
  const args = ['run', 'build'];
  if (useLocalFixtures) args.push('--', '--config', 'astro.config.test.mjs');
  await new Promise((resolve, reject) => {
    const child = spawn('npm', args, {
      cwd: root,
      env: { ...process.env, ...extraEnv },
      stdio: 'inherit',
    });
    child.on('error', reject);
    child.on('exit', (code) => code === 0 ? resolve() : reject(new Error(`Astro build exited ${code}`)));
  });
}

async function serve(directory, entries) {
  const routes = new Map([
    ['/', path.join(directory, 'index.html')],
    ...entries.map((entry) => [`/entry/${entry.id}/`, path.join(directory, 'entry', entry.id, 'index.html')]),
  ]);
  const server = createServer(async (request, response) => {
    const file = routes.get(new URL(request.url, 'http://localhost').pathname);
    if (request.method !== 'GET' || !file) {
      response.statusCode = 404;
      response.end('not found');
      return;
    }
    try {
      response.setHeader('content-type', 'text/html; charset=utf-8');
      response.end(await readFile(file));
    } catch {
      response.statusCode = 404;
      response.end('not found');
    }
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  return { server, origin: `http://127.0.0.1:${server.address().port}` };
}

async function captureBrowserViewports(origin, entries) {
  const chrome = process.env.CHROME_BIN ?? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
  if (!existsSync(chrome)) {
    console.log('Chrome screenshots skipped; responsive HTML checks still passed. Set CHROME_BIN to enable them.');
    return;
  }

  const screenshots = [];
  try {
    const pages = ['/', ...entries.map((entry) => `/entry/${entry.id}/`)];
    for (const [label, size] of [['mobile', '390,844'], ['desktop', '1440,900']]) {
      for (const [index, page] of pages.entries()) {
        const screenshot = path.join(fixtureDirectory, `reader-${runId}-${label}-${index}.png`);
        screenshots.push(screenshot);
        await new Promise((resolve, reject) => {
          const child = spawn(chrome, [
            '--headless=new', '--disable-gpu', '--hide-scrollbars',
            `--window-size=${size}`, `--screenshot=${screenshot}`, `${origin}${page}`,
          ], { stdio: 'ignore' });
          child.on('error', reject);
          child.on('exit', (code) => code === 0 ? resolve() : reject(new Error(`Chrome screenshot exited ${code}`)));
        });
        const image = await readFile(screenshot);
        assert.equal(image.subarray(1, 4).toString(), 'PNG');
        assert.equal(image.readUInt32BE(16), Number(size.split(',')[0]));
        assert.equal(image.readUInt32BE(20), Number(size.split(',')[1]));
      }
    }
    console.log('Headless Chrome rendered the index and entry pages at mobile and desktop viewport sizes.');
  } finally {
    await Promise.all(screenshots.map((file) => unlink(file).catch(() => {})));
  }
}

try {
  await assert.rejects(access(fixturePath), { code: 'ENOENT' }, 'test will not overwrite a local fixture');
  await assert.rejects(access(cloudflareDirectory), { code: 'ENOENT' }, 'test will not alter existing Cloudflare state or output');
  cloudflareOwned = true;
  await build(false);
  const emptyIndex = await readFile(path.join(output, 'index.html'), 'utf8');
  assert.match(emptyIndex, /Belum ada tulisan/);
  assert.match(emptyIndex, /href="\/about\/"/);
  assert.doesNotMatch(emptyIndex, /Synthetic entry|Untitled entry/);
  const about = await readFile(path.join(output, 'about', 'index.html'), 'utf8');
  assert.match(about, /kecerdasan buatan \(AI\)/);

  await mkdir(fixtureDirectory, { recursive: true });
  await writeFile(fixturePath, JSON.stringify(fixtureEntries));
  fixtureCreated = true;
  await rm(output, { recursive: true, force: true });
  await build(true);
  const index = await readFile(path.join(output, 'index.html'), 'utf8');
  assert.ok(index.includes(titledTitle));
  assert.ok(index.includes(untitledContent));
  assert.ok(index.includes(`/entry/${titledId}/`));
  assert.ok(index.includes(`/entry/${untitledId}/`));
  assert.ok(!index.includes(encodeURIComponent(titledTitle)), 'the URL does not include a title slug');

  const titled = await readFile(path.join(output, 'entry', titledId, 'index.html'), 'utf8');
  const untitled = await readFile(path.join(output, 'entry', untitledId, 'index.html'), 'utf8');
  assert.ok(titled.includes(titledContent));
  assert.ok(untitled.includes(untitledContent));
  assert.match(titled, /lang="id"/);
  assert.match(titled, /12 Desember 2026/);
  assert.match(titled, /name="viewport"/);
  assert.match(titled, /prefers-reduced-motion/);
  assert.match(titled, /48rem/);
  assert.doesNotMatch(titled, /Notion|NOTION_API_KEY/);

  const updatedTitle = `Revised ${runId}`;
  const updatedEntries = fixtureEntries.map((entry) => entry.id === titledId ? { ...entry, title: updatedTitle } : entry);
  await writeFile(fixturePath, JSON.stringify(updatedEntries));
  await rm(output, { recursive: true, force: true });
  await build(true);
  const renamedIndex = await readFile(path.join(output, 'index.html'), 'utf8');
  const renamedEntry = await readFile(path.join(output, 'entry', titledId, 'index.html'), 'utf8');
  assert.ok(renamedIndex.includes(`/entry/${titledId}/`), 'renaming keeps the existing address');
  assert.ok(renamedIndex.includes(updatedTitle));
  assert.ok(renamedEntry.includes(updatedTitle));
  assert.ok(renamedEntry.includes(titledContent));

  const syntheticIdentity = {
    title: 'Synthetic Diary',
    tagline: 'Synthetic tagline',
    accentColor: '#356859',
    favicon: '/favicon.svg',
    dotAppearance: 'spark',
    headerNote: 'Synthetic header note',
    footerNote: 'Synthetic footer note',
    interfaceCopy: {
      home: 'Synthetic Home', archive: 'Synthetic Archive', about: 'Synthetic About',
      latest: 'Synthetic Latest', older: 'Synthetic Older', backToList: 'Synthetic Back',
      previousPage: 'Previous', nextPage: 'Next', emptyState: 'Synthetic empty state',
      archiveDescription: 'Synthetic archive description', emptyArchive: 'Synthetic archive empty',
    },
    about: 'Synthetic disclosure: I am an AI (artificial intelligence).',
  };
  await rm(output, { recursive: true, force: true });
  await build(true, { GITA_DIARY_APPROVED_SITE_IDENTITY_JSON: JSON.stringify(syntheticIdentity) });
  const identityIndex = await readFile(path.join(output, 'index.html'), 'utf8');
  const identityAbout = await readFile(path.join(output, 'about', 'index.html'), 'utf8');
  assert.match(identityIndex, /Synthetic Diary/);
  assert.match(identityIndex, /Synthetic tagline/);
  assert.match(identityIndex, /Synthetic header note/);
  assert.match(identityIndex, /Synthetic Home/);
  assert.match(identityIndex, /Synthetic footer note/);
  assert.match(identityAbout, /Synthetic disclosure: I am an AI/);
  assert.match(identityIndex, /dot-spark/);
  assert.match(identityIndex, /--site-accent:#356859/);
  assert.match(identityIndex, /--site-accent-dark:#9c8a79/);
  assert.match(identityIndex, /prefers-color-scheme:dark/);
  assert.match(identityIndex, /animation:4s ease-in-out infinite breathe/);
  assert.match(identityIndex, /prefers-reduced-motion:reduce/);
  assert.match(identityIndex, /gita-dot[^}]*animation:none/);

  const { server, origin } = await serve(output, updatedEntries);
  try {
    const indexResponse = await fetch(origin);
    assert.equal(indexResponse.status, 200);
    const liveIndex = await indexResponse.text();
    const entryLinks = [...liveIndex.matchAll(/href="(\/entry\/[^\"]+)"/g)].map((match) => match[1]);
    assert.equal(entryLinks.length, updatedEntries.length, 'index links every entry');
    for (const entry of updatedEntries) {
      const entryPath = `/entry/${entry.id}/`;
      assert.ok(entryLinks.includes(entryPath), 'index links by stable entry ID');
      const entryResponse = await fetch(new URL(entryPath, origin));
      assert.equal(entryResponse.status, 200);
      assert.ok((await entryResponse.text()).includes(entry.content), 'permanent link opens matching content');
    }
    assert.equal((await fetch(`${origin}/../../package.json`)).status, 404, 'local preview serves only the allowlisted pages');
    await captureBrowserViewports(origin, updatedEntries);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }

  console.log('Reader build checks passed (empty archive, title-independent URLs, disposable entries, served links, responsive styles).');
} finally {
  if (cloudflareOwned) await rm(cloudflareDirectory, { recursive: true, force: true });
  if (fixtureCreated) {
    await unlink(fixturePath);
    await rmdir(fixtureDirectory).catch(() => {});
  }
}
