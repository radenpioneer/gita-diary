import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createServer } from 'node:http';
import { existsSync } from 'node:fs';
import { access, mkdir, mkdtemp, readFile, rm, rmdir, unlink, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

const root = process.cwd();
const fixtureDirectory = path.join(root, '.local');
const fixturePath = path.join(fixtureDirectory, 'entries.json');
const cloudflareDirectory = path.join(root, '.cloudflare');
const distDirectory = path.join(root, 'dist');
const astroDirectory = path.join(root, '.astro');
const output = path.join(cloudflareDirectory, 'output/v1/workers/default/assets');
let fixtureOwned = false;
let cloudflareOwned = false;
let distOwned = false;
let astroOwned = false;
const entries = [
  { id: 'year-end', title: 'Akhir tahun', content: 'Menutup tahun.', publishedAt: '2026-12-31T23:45:00+07:00' },
  { id: 'new-year-one', title: 'Pagi baru', content: 'Hari pertama.', publishedAt: '2027-01-01T08:00:00+07:00' },
  { id: 'new-year-two', title: 'Catatan siang', content: 'Hari pertama juga.', publishedAt: '2027-01-01T14:00:00+07:00' },
  { id: 'after-gap', title: 'Kembali menulis', content: 'Hari ketiga. [Kilas balik](/entry/year-end/) [Tautan tidak tersedia](/entry/not-real/)', publishedAt: '2027-01-03T10:00:00+07:00' },
];

function relativeLuminance(hex) {
  const channels = hex.match(/[a-f\d]{2}/gi).map((pair) => parseInt(pair, 16) / 255).map((channel) =>
    channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4);
  return channels[0] * 0.2126 + channels[1] * 0.7152 + channels[2] * 0.0722;
}

function assertContrast(foreground, background, minimum = 4.5) {
  const a = relativeLuminance(foreground);
  const b = relativeLuminance(background);
  const ratio = (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
  assert.ok(ratio >= minimum, foreground + ' on ' + background + ' contrast ratio ' + ratio.toFixed(2));
}

async function build() {
  await new Promise((resolve, reject) => {
    const child = spawn('npm', ['run', 'build', '--', '--config', 'astro.config.test.mjs'], { cwd: root, stdio: 'inherit' });
    child.on('error', reject);
    child.on('exit', (code) => code === 0 ? resolve() : reject(new Error(`Astro build exited ${code}`)));
  });
}

async function captureViewports() {
  const chrome = process.env.CHROME_BIN ?? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
  if (!existsSync(chrome)) {
    console.log('Chrome screenshots skipped; static responsive breakpoint checks passed.');
    return;
  }
  const screenshots = [];
  try {
    for (const [label, size] of [['mobile', '390,844'], ['desktop', '1440,900']]) {
      for (const route of ['archive/2027/01/01/index.html', 'entry/new-year-two/index.html']) {
        const screenshot = path.join(fixtureDirectory, 'ticket-07-' + label + '-' + path.basename(path.dirname(path.dirname(route))) + '.png');
        screenshots.push(screenshot);
        const fileUrl = new URL('file://' + path.join(output, route)).href;
        await new Promise((resolve, reject) => {
          const child = spawn(chrome, [
            '--headless=new', '--disable-gpu', '--hide-scrollbars',
            '--window-size=' + size, '--screenshot=' + screenshot, fileUrl,
          ], { stdio: 'ignore' });
          child.on('error', reject);
          child.on('exit', (code) => code === 0 ? resolve() : reject(new Error('Chrome screenshot exited ' + code)));
        });
        const image = await readFile(screenshot);
        assert.equal(image.subarray(1, 4).toString(), 'PNG');
        assert.equal(image.readUInt32BE(16), Number(size.split(',')[0]));
        assert.equal(image.readUInt32BE(20), Number(size.split(',')[1]));
      }
    }
    console.log('Archive and entry pages rendered at mobile and desktop viewport sizes.');
  } finally {
    await Promise.all(screenshots.map((file) => unlink(file).catch(() => {})));
  }
}

async function verifyMobileKeyboardFocus() {
  const chrome = process.env.CHROME_BIN ?? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
  if (!existsSync(chrome)) {
    console.log('Mobile keyboard focus test skipped; Chrome unavailable.');
    return;
  }
  const routes = new Map([
    ['/archive/2027/', path.join(output, 'archive/2027/index.html')],
    ['/entry/new-year-two/', path.join(output, 'entry/new-year-two/index.html')],
  ]);
  let server;
  let serverListening = false;
  let profile;
  let browser;
  let socket;
  let browserError;
  let commandId = 0;
  const pending = new Map();
  try {
    server = createServer(async (request, response) => {
      const route = new URL(request.url, 'http://localhost').pathname;
      const file = routes.get(route);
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
    const origin = 'http://127.0.0.1:' + server.address().port;
    profile = await mkdtemp(path.join(os.tmpdir(), 'gita-diary-ticket-07-'));
    browser = spawn(chrome, [
      '--headless=new', '--disable-gpu', '--no-first-run', '--no-default-browser-check',
      '--remote-debugging-port=0', '--user-data-dir=' + profile, 'about:blank',
    ], { stdio: 'ignore' });
    browser.once('error', (error) => { browserError = error; });
    const portFile = path.join(profile, 'DevToolsActivePort');
    let port;
    for (let attempt = 0; attempt < 100 && !port; attempt += 1) {
      if (browserError) throw browserError;
      try { port = (await readFile(portFile, 'utf8')).split('\n')[0]; }
      catch { await new Promise((resolve) => setTimeout(resolve, 100)); }
    }
    assert.ok(port, 'Chrome starts its local DevTools endpoint');
    const targets = await (await fetch('http://127.0.0.1:' + port + '/json/list')).json();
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
    const pressTab = async () => {
      const event = { key: 'Tab', code: 'Tab', windowsVirtualKeyCode: 9, nativeVirtualKeyCode: 9 };
      await command('Input.dispatchKeyEvent', { ...event, type: 'keyDown' });
      await command('Input.dispatchKeyEvent', { ...event, type: 'keyUp' });
    };
    const navigate = async (route) => {
      await command('Page.navigate', { url: origin + route });
      for (let attempt = 0; attempt < 100; attempt += 1) {
        if (await evaluate('document.readyState') === 'complete' &&
            await evaluate('location.pathname') === route) return;
        await new Promise((resolve) => setTimeout(resolve, 50));
      }
      assert.fail('Chrome did not load ' + route);
    };
    const assertFocusedWithVisibleRing = async (href) => {
      assert.equal(await evaluate('document.activeElement.getAttribute("href")'), href);
      assert.equal(await evaluate('getComputedStyle(document.activeElement).outlineStyle'), 'solid');
      assert.equal(await evaluate('getComputedStyle(document.activeElement).outlineWidth'), '3px');
    };

    await command('Page.enable');
    await command('Runtime.enable');
    await command('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 1, mobile: true });
    await navigate('/archive/2027/');
    for (let index = 0; index < 5; index += 1) await pressTab();
    await assertFocusedWithVisibleRing('/archive/2027/01/03/');
    await navigate('/entry/new-year-two/');
    for (let index = 0; index < 4; index += 1) await pressTab();
    await assertFocusedWithVisibleRing('/entry/new-year-one/');
    await pressTab();
    await assertFocusedWithVisibleRing('/entry/after-gap/');
    console.log('Chrome verified Tab focus rings on archive-day and adjacent-entry links at 390×844.');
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
  await assert.rejects(access(fixturePath), { code: 'ENOENT' }, 'never overwrite an existing local fixture');
  await assert.rejects(access(cloudflareDirectory), { code: 'ENOENT' }, 'never alter existing Cloudflare output');
  await assert.rejects(access(distDirectory), { code: 'ENOENT' }, 'never alter existing build output');
  await assert.rejects(access(astroDirectory), { code: 'ENOENT' }, 'never alter existing generated Astro state');
  cloudflareOwned = true;
  distOwned = true;
  astroOwned = true;
  await build();
  const emptyArchive = await readFile(path.join(output, 'archive/index.html'), 'utf8');
  assert.match(emptyArchive, /Belum ada tulisan untuk diarsipkan/);
  const missingPage = await readFile(path.join(output, '404.html'), 'utf8');
  assert.match(missingPage, /Halaman tidak ditemukan/);
  assert.match(missingPage, /Tautan ini mungkin sudah berubah/);
  await rm(cloudflareDirectory, { recursive: true, force: true });
  await mkdir(fixtureDirectory, { recursive: true });
  fixtureOwned = true;
  await writeFile(fixturePath, JSON.stringify(entries));
  await build();

  const page = async (route) => readFile(path.join(output, route, 'index.html'), 'utf8');
  const year = await page('archive/2027');
  assert.match(year, /2027/);
  assert.match(year, /Januari/);
  assert.match(year, /1 Januari 2027/);
  assert.match(year, /3 Januari 2027/);
  assert.doesNotMatch(year, /2 Januari 2027/, 'a skipped day remains empty');
  assert.ok(year.indexOf('3 Januari 2027') < year.indexOf('1 Januari 2027'), 'archive is newest first');
  assert.match(year, /<h2[^>]*><a href="\/archive\/2027\/01\/03\/"[^>]*>3 Januari 2027<\/a><\/h2>/, 'year-view heading link retains its month');

  const month = await page('archive/2027/01');
  assert.match(month, /Pagi baru/);
  assert.match(month, /Catatan siang/);
  assert.match(month, /href="\/entry\/new-year-one\/"/);
  assert.match(month, /href="\/entry\/new-year-two\/"/);
  const day = await page('archive/2027/01/01');
  assert.ok(day.indexOf('Catatan siang') < day.indexOf('Pagi baru'), 'same WIB day has multiple ordered entries');

  const last = await readFile(path.join(output, 'entry/year-end/index.html'), 'utf8');
  const first = await readFile(path.join(output, 'entry/after-gap/index.html'), 'utf8');
  const middle = await readFile(path.join(output, 'entry/new-year-two/index.html'), 'utf8');
  assert.match(last, /href="\/entry\/new-year-one\/"/);
  assert.doesNotMatch(last, /Sebelumnya/, 'oldest entry has no previous entry');
  assert.match(first, /href="\/entry\/new-year-two\/"/);
  assert.doesNotMatch(first, /Selanjutnya/, 'newest entry has no next entry');
  assert.match(middle, /href="\/entry\/new-year-one\/"/);
  assert.match(middle, /href="\/entry\/after-gap\/"/);
  assert.match(first, /prefers-reduced-motion/);
  assert.match(first, /focus-visible/);
  assert.match(first, /@media\s*\(prefers-color-scheme:\s*dark\)/);
  assert.match(first, /max-width:\s*42rem/);
  const referenced = await readFile(path.join(output, 'entry/after-gap/index.html'), 'utf8');
  assert.match(referenced, /href="\/entry\/year-end\/"[^>]*>Kilas balik/);
  assert.doesNotMatch(referenced, /href="\/entry\/not-real\/"/, 'unpublished or missing references are not linked');
  assert.match(referenced, /:focus-visible/);
  assert.match(referenced, /outline:3px solid var\(--accent\)/);
  assert.match(referenced, /--muted:#716b60/);
  assert.match(referenced, /--paper:#1f211f/);
  assertContrast('#25231f', '#f7f3e9');
  assertContrast('#716b60', '#f7f3e9');
  assertContrast('#8a4938', '#f7f3e9');
  assertContrast('#eee9df', '#1f211f');
  assertContrast('#b3ac9f', '#1f211f');
  assertContrast('#e1a18e', '#1f211f');
  await verifyMobileKeyboardFocus();
  await captureViewports();
  console.log('Archive behavior checks passed: WIB year/month/day routes, skipped days, same-day entries, year boundary and adjacent links.');
} finally {
  if (cloudflareOwned) await rm(cloudflareDirectory, { recursive: true, force: true });
  if (distOwned) await rm(distDirectory, { recursive: true, force: true });
  if (astroOwned) await rm(astroDirectory, { recursive: true, force: true });
  if (fixtureOwned) {
    await unlink(fixturePath).catch(() => {});
    await rmdir(fixtureDirectory).catch(() => {});
  }
}
