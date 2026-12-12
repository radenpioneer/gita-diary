import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { spawn } from 'node:child_process';
import { createServer } from 'node:http';
import { access, mkdir, mkdtemp, readFile, rm, rmdir, unlink, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

const root = process.cwd();
const fixtureDirectory = path.join(root, '.local');
const fixturePath = path.join(fixtureDirectory, 'entries.json');
const output = path.join(root, '.cloudflare/output/v1/workers/default/assets');
const cloudflareDirectory = path.join(root, '.cloudflare');
let fixtureCreated = false;
let cloudflareOwned = false;

const entry = (id, publishedAt, content = `Entry ${id}.`, title) => ({
  id,
  publishedAt,
  content,
  ...(title ? { title } : {}),
});

async function build(entries) {
  await writeFile(fixturePath, JSON.stringify(entries));
  await rm(output, { recursive: true, force: true });
  await new Promise((resolve, reject) => {
    const child = spawn('npm', ['run', 'build', '--', '--config', 'astro.config.test.mjs'], {
      cwd: root,
      stdio: 'inherit',
    });
    child.on('error', reject);
    child.on('exit', (code) => code === 0 ? resolve() : reject(new Error(`Astro build exited ${code}`)));
  });
  return readFile(path.join(output, 'index.html'), 'utf8');
}

function rowCount(html) {
  return [...html.matchAll(/class="entry-row"/g)].length;
}

async function verifyMobileKeyboardNavigation() {
  const chrome = process.env.CHROME_BIN ?? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
  if (!await access(chrome).then(() => true, () => false)) {
    console.log('Small-screen keyboard interaction skipped; Chrome is unavailable.');
    return;
  }

  const routes = new Map([
    ['/', path.join(output, 'index.html')],
    ['/page/2/', path.join(output, 'page', '2', 'index.html')],
  ]);
  let server;
  let serverListening = false;
  let profile;
  let browser;
  let browserSpawnError;
  let socket;
  let commandId = 0;
  const pending = new Map();

  try {
    server = createServer(async (request, response) => {
      const file = routes.get(new URL(request.url, 'http://localhost').pathname);
      if (request.method !== 'GET' || !file) {
        response.statusCode = 404;
        response.end('not found');
        return;
      }
      response.setHeader('content-type', 'text/html; charset=utf-8');
      response.end(await readFile(file));
    });
    await new Promise((resolve, reject) => {
      server.once('error', reject);
      server.listen(0, '127.0.0.1', resolve);
    });
    serverListening = true;
    const origin = `http://127.0.0.1:${server.address().port}`;
    profile = await mkdtemp(path.join(os.tmpdir(), 'gita-diary-ticket-06-'));

    browser = spawn(chrome, [
      '--headless=new', '--disable-gpu', '--no-first-run', '--no-default-browser-check',
      '--remote-debugging-port=0', `--user-data-dir=${profile}`, 'about:blank',
    ], { stdio: 'ignore' });
    browser.once('error', (error) => { browserSpawnError = error; });
    const portFile = path.join(profile, 'DevToolsActivePort');
    let port;
    for (let attempt = 0; attempt < 100 && !port; attempt += 1) {
      if (browserSpawnError) throw browserSpawnError;
      try { port = (await readFile(portFile, 'utf8')).split('\n')[0]; }
      catch { await new Promise((resolve) => setTimeout(resolve, 100)); }
    }
    if (browserSpawnError) throw browserSpawnError;
    assert.ok(port, 'Chrome starts its local DevTools endpoint');
    const targets = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
    const pageTarget = targets.find(({ type }) => type === 'page');
    assert.ok(pageTarget?.webSocketDebuggerUrl, 'Chrome exposes a page target');
    socket = new WebSocket(pageTarget.webSocketDebuggerUrl);
    await new Promise((resolve, reject) => {
      socket.addEventListener('open', resolve, { once: true });
      socket.addEventListener('error', reject, { once: true });
    });
    socket.addEventListener('message', ({ data }) => {
      const message = JSON.parse(data);
      const result = pending.get(message.id);
      if (!result) return;
      pending.delete(message.id);
      message.error ? result.reject(new Error(message.error.message)) : result.resolve(message.result);
    });

    const command = (method, params = {}) => new Promise((resolve, reject) => {
      const id = ++commandId;
      pending.set(id, { resolve, reject });
      socket.send(JSON.stringify({ id, method, params }));
    });
    const evaluate = async (expression) => {
      const result = await command('Runtime.evaluate', { expression, returnByValue: true });
      if (result.exceptionDetails) throw new Error(result.exceptionDetails.text);
      return result.result.value;
    };
    const press = async (key, code, windowsVirtualKeyCode) => {
      const event = { key, code, windowsVirtualKeyCode, nativeVirtualKeyCode: windowsVirtualKeyCode };
      await command('Input.dispatchKeyEvent', { ...event, type: 'keyDown' });
      await command('Input.dispatchKeyEvent', { ...event, type: 'keyUp' });
    };

    await command('Page.enable');
    await command('Runtime.enable');
    await command('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 1, mobile: true });
    await command('Page.navigate', { url: origin });
    for (let attempt = 0; attempt < 100; attempt += 1) {
      if (await evaluate('document.readyState') === 'complete') break;
      await new Promise((resolve) => setTimeout(resolve, 50));
    }

    await press('Tab', 'Tab', 9);
    assert.equal(await evaluate('document.activeElement.getAttribute("aria-label")'), 'Beranda catatan');
    await press('Tab', 'Tab', 9);
    assert.equal(await evaluate('document.activeElement.getAttribute("href")'), '/archive/');
    assert.notEqual(await evaluate('getComputedStyle(document.activeElement).outlineStyle'), 'none', 'keyboard focus is visible on mobile');
    for (let index = 0; index < 31; index += 1) await press('Tab', 'Tab', 9);
    assert.equal(await evaluate('document.activeElement.getAttribute("href")'), '/page/2/', 'keyboard reaches the next-page link after the index rows');
    await press('Enter', 'Enter', 13);
    for (let attempt = 0; attempt < 100; attempt += 1) {
      if (await evaluate('location.pathname') === '/page/2/') break;
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
    assert.equal(await evaluate('location.pathname'), '/page/2/', 'Enter opens the next page');
    console.log('Chrome verified mobile keyboard focus, visible focus styling, and Enter navigation to page 2 at 390×844.');
  } finally {
    socket?.close();
    if (browser?.pid && browser.exitCode === null && browser.signalCode === null) {
      const exited = new Promise((resolve) => browser.once('exit', resolve));
      browser.kill();
      await exited;
    }
    if (profile) await rm(profile, { recursive: true, force: true });
    if (serverListening) await new Promise((resolve) => server.close(resolve));
  }
}

try {
  await assert.rejects(access(fixturePath), { code: 'ENOENT' }, 'test will not overwrite a local fixture');
  await assert.rejects(access(cloudflareDirectory), { code: 'ENOENT' }, 'test will not alter existing Cloudflare state');
  cloudflareOwned = true;
  await mkdir(fixtureDirectory, { recursive: true });
  fixtureCreated = true;

  const empty = await build([]);
  assert.match(empty, /Belum ada tulisan/);
  assert.match(empty, /href="\/archive\/"/);
  assert.equal(rowCount(empty), 0);
  assert.doesNotMatch(empty, /data-page-link/);

  const thirty = Array.from({ length: 30 }, (_, index) =>
    entry(`thirty-${index}-${randomBytes(3).toString('hex')}`, new Date(Date.UTC(2026, 11, 1, 0, index)).toISOString()),
  );
  const pageOneOfThirty = await build(thirty);
  assert.equal(rowCount(pageOneOfThirty), 30);
  assert.doesNotMatch(pageOneOfThirty, /data-page-link/);

  const older = entry(`older-${randomBytes(3).toString('hex')}`, '2026-12-12T08:00:00+07:00', 'Kisah yang pertama. Isi lengkapnya tetap apa adanya.');
  const newer = entry(`newer-${randomBytes(3).toString('hex')}`, '2026-12-12T15:30:00+07:00', 'Pembuka yang amat panjang '.repeat(5) + 'dan kalimat kedua.', '');
  const longTitle = entry(`titled-${randomBytes(3).toString('hex')}`, '2026-12-12T12:00:00+07:00', 'Isi tidak berubah.', 'J'.repeat(90));
  const twentyEight = thirty.slice(0, 28);
  const thirtyOne = [...twentyEight, older, newer, longTitle];
  const pageOne = await build(thirtyOne);
  assert.equal(rowCount(pageOne), 30);
  assert.match(pageOne, /data-page-link[^>]*href="\/page\/2\/"|href="\/page\/2\/"[^>]*data-page-link/);
  assert.match(pageOne, /aria-disabled="true"[^>]*>sebelumnya/);
  assert.doesNotMatch(pageOne, /aria-disabled="true"[^>]*>selanjutnya/);
  assert.ok(pageOne.indexOf(`/entry/${newer.id}/`) < pageOne.indexOf(`/entry/${older.id}/`), 'same-day entries remain newest first');
  assert.ok(pageOne.includes(`${'J'.repeat(79)}…`), 'long title is capped at 80 characters');
  assert.match(pageOne, /rel="next"/);
  assert.match(pageOne, /data-relative-time/);
  assert.match(pageOne, /12 Desember 2026 WIB/);
  assert.match(pageOne, /<script type="module">[\s\S]*RelativeTimeFormat/);
  assert.match(pageOne, /focus-visible/);
  assert.match(pageOne, /@media/);

  const pageTwo = await readFile(path.join(output, 'page', '2', 'index.html'), 'utf8');
  assert.equal(rowCount(pageTwo), 1);
  assert.ok(pageTwo.includes(`/entry/${twentyEight[0].id}/`), 'entry links use stable IDs');
  assert.match(pageTwo, /sebelumnya/);
  assert.match(pageTwo, /aria-disabled="true"[^>]*>selanjutnya/);
  const firstSentence = newer.content.split('dan kalimat kedua.')[0].trim();
  assert.ok(pageOne.includes(firstSentence.slice(0, 79) + '…'), 'untitled label uses the first sentence capped at 80 characters');
  const detail = await readFile(path.join(output, 'entry', longTitle.id, 'index.html'), 'utf8');
  assert.ok(detail.includes('Isi tidak berubah.'), 'index excerpt does not alter the permanent entry body');

  const numberedRows = [...pageTwo.matchAll(/class="entry-number"[^>]*>(\d+)/g)].map((match) => match[1]);
  assert.deepEqual(numberedRows, ['1'], 'numbers indicate list position on each page');
  await verifyMobileKeyboardNavigation();
  console.log('Ticket 06 build checks passed: empty, 30/31 entries, paging boundaries, WIB dates, relative-time runtime, same-day order, excerpts and mobile keyboard navigation.');
} finally {
  if (cloudflareOwned) await rm(cloudflareDirectory, { recursive: true, force: true });
  if (fixtureCreated) {
    await unlink(fixturePath).catch(() => {});
    await rmdir(fixtureDirectory).catch(() => {});
  }
}
