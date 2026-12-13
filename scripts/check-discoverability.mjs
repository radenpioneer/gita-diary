import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { spawn } from 'node:child_process';
import { access, lstat, mkdir, readFile, readdir, rm } from 'node:fs/promises';
import path from 'node:path';

const root = process.cwd();
const local = path.join(root, '.local');
const runId = randomUUID();
const publicBuildDir = `.local/builds/ticket-09-public-${runId}`;
const privateBuildDir = `.local/builds/ticket-09-private-${runId}`;
const placeholderBuildDir = `.local/builds/ticket-09-placeholder-${runId}`;
const publicCacheDir = `.local/builds/ticket-09-cache-public-${runId}`;
const privateCacheDir = `.local/builds/ticket-09-cache-private-${runId}`;
const placeholderCacheDir = `.local/builds/ticket-09-cache-placeholder-${runId}`;
const publicOutput = path.join(root, publicBuildDir);
const privateOutput = path.join(root, privateBuildDir);
const placeholderOutput = path.join(root, placeholderBuildDir);
const cachePaths = [publicCacheDir, privateCacheDir, placeholderCacheDir].map((cache) => path.join(root, cache));
const publishedBaseline = path.join(local, 'published-entries.json');
const cloudflareOutput = path.join(root, '.cloudflare', 'output');
const publicEntry = {
  id: 'approved-entry', title: 'Catatan yang disetujui', content: 'Ini tulisan yang sudah disetujui.',
  publishedAt: '2026-12-12T10:45:00+07:00',
};
const untitledEntry = {
  id: 'untitled-entry', content: 'Kalimat pembuka tanpa judul, tetap punya alamat permanen.',
  publishedAt: '2026-12-12T08:00:00+07:00',
};
const laterUntitled = {
  id: 'later-untitled', content: 'Catatan lain pada hari yang sama.',
  publishedAt: '2026-12-12T23:59:00+07:00',
};
const controlEntry = {
  id: 'control-character', title: 'Karakter kontrol', content: 'Kontrol XML: sebelum\u0001sesudah.',
  publishedAt: '2026-12-11T08:00:00+07:00',
};
const previewEntry = {
  id: 'private-preview', title: 'DRAFT-MARKER-TICKET-09', content: 'PRIVATE-CONTENT-TICKET-09',
  publishedAt: '2026-12-13T10:45:00+07:00', privateProperty: 'PRIVATE-PROPERTY-TICKET-09',
};
const publicEntries = [publicEntry, untitledEntry, laterUntitled, controlEntry,
  ...Array.from({ length: 27 }, (_, index) => ({
    id: `older-${index}`, title: `Contoh arsip ${index}`, content: 'Teks sintetis untuk pengujian paginasi.',
    publishedAt: '2026-12-10T05:00:00+07:00',
  })),
];
const previewEntries = [publicEntry, previewEntry];
let ownsPublicOutput = false;
let ownsPrivateOutput = false;
let ownsPlaceholderOutput = false;
const ownsCaches = [false, false, false];

async function snapshot(location) {
  let info;
  try {
    info = await lstat(location);
  } catch (error) {
    if (error instanceof Error && 'code' in error && error.code === 'ENOENT') return null;
    throw error;
  }
  const metadata = { mode: info.mode, size: info.size, mtimeMs: info.mtimeMs, ino: info.ino };
  if (!info.isDirectory()) return { type: info.isFile() ? 'file' : 'other', ...metadata };
  const children = await readdir(location);
  return {
    type: 'directory', ...metadata,
    children: await Promise.all(children.sort().map(async (name) => [name, await snapshot(path.join(location, name))])),
  };
}

async function build(config, entries, outputDir, cacheDir) {
  const env = {
    ...process.env,
    GITA_DIARY_TEST_ENTRIES_JSON: JSON.stringify(entries),
    GITA_DIARY_TEST_OUTPUT_DIR: outputDir,
    GITA_DIARY_TEST_CACHE_DIR: cacheDir,
  };
  await new Promise((resolve, reject) => {
    const child = spawn('npm', ['run', 'build', '--', '--config', config], {
      cwd: root, env, stdio: 'inherit',
    });
    child.on('error', reject);
    child.on('exit', (code) => code === 0 ? resolve() : reject(new Error(`${config} exited ${code}`)));
  });
}

async function readTree(directory) {
  const files = await readdir(directory, { withFileTypes: true });
  return (await Promise.all(files.map(async (file) => {
    const location = path.join(directory, file.name);
    return file.isDirectory() ? readTree(location) : readFile(location);
  }))).flat().map((value) => value.toString('utf8')).join('\n');
}

async function assertXml(xml) {
  const result = await new Promise((resolve, reject) => {
    const parser = spawn('python3', ['-c', 'import sys, xml.etree.ElementTree as ET; ET.fromstring(sys.stdin.read())']);
    let stderr = '';
    parser.stderr.on('data', (chunk) => { stderr += chunk; });
    parser.on('exit', (code) => resolve({ code, stderr }));
    parser.on('error', reject);
    parser.stdin.end(xml);
  });
  assert.equal(result.code, 0, `an independent XML consumer parses the artifact: ${result.stderr}`);
}

try {
  assert.equal(await snapshot(publicOutput), null, 'public test owns a unique output directory');
  assert.equal(await snapshot(privateOutput), null, 'private test owns a unique output directory');
  assert.equal(await snapshot(placeholderOutput), null, 'placeholder test owns a unique output directory');
  await Promise.all(cachePaths.map(async (cache) => assert.equal(await snapshot(cache), null, 'test owns a unique cache directory')));
  const baselineBefore = await snapshot(publishedBaseline);
  const cloudflareBefore = await snapshot(cloudflareOutput);

  ownsPublicOutput = true;
  ownsCaches[0] = true;
  await build('astro.config.public-test.mjs', publicEntries, publicBuildDir, publicCacheDir);
  const feed = await readFile(path.join(publicOutput, 'rss.xml'), 'utf8');
  const sitemap = await readFile(path.join(publicOutput, 'sitemap.xml'), 'utf8');
  const index = await readFile(path.join(publicOutput, 'index.html'), 'utf8');
  const page = await readFile(path.join(publicOutput, 'entry', publicEntry.id, 'index.html'), 'utf8');
  assert.match(feed, /<rss version="2\.0"/);
  assert.match(feed, /<title>Catatan yang disetujui<\/title>/);
  assert.match(feed, /<link>https:\/\/gita-diary\.invalid\/entry\/approved-entry\/<\/link>/);
  assert.match(feed, /<pubDate>Sat, 12 Dec 2026 03:45:00 GMT<\/pubDate>/);
  assert.match(feed, /<title>Kalimat pembuka tanpa judul, tetap punya alamat permanen\.<\/title>/);
  assert.match(sitemap, /https:\/\/gita-diary\.invalid\/entry\/approved-entry\//);
  assert.match(sitemap, /https:\/\/gita-diary\.invalid\/entry\/untitled-entry\//);
  assert.match(sitemap, /<lastmod>2026-12-12T03:45:00\.000Z<\/lastmod>/);
  assert.doesNotMatch(feed, /\u0001/);
  assert.doesNotMatch(feed + sitemap + page, /PRIVATE-(?:CONTENT|PROPERTY)-TICKET-09|DRAFT-MARKER-TICKET-09/);
  assert.doesNotMatch(await readTree(publicOutput), /PRIVATE-(?:CONTENT|PROPERTY)-TICKET-09|DRAFT-MARKER-TICKET-09|NOTION_API_KEY/);
  assert.match(page, /<meta name="robots" content="index,follow"/);
  assert.match(index, /<meta name="robots" content="index,follow"/);
  assert.match(index, /application\/rss\+xml/);
  assert.match(index, /Catatan yang disetujui/);
  assert.match(page, /<link rel="canonical" href="https:\/\/gita-diary\.invalid\/entry\/approved-entry\/"/);
  assert.match(page, /property="og:url" content="https:\/\/gita-diary\.invalid\/entry\/approved-entry\/"/);
  assert.match(page, /<meta property="og:description" content="Ini tulisan yang sudah disetujui\."/);
  const jsonLd = (html) => JSON.parse(html.match(/<script type="application\/ld\+json">([^<]*)<\/script>/)[1]);
  const origin = 'https://gita-diary.invalid';
  const about = await readFile(path.join(publicOutput, 'about/index.html'), 'utf8');
  const notFound = await readFile(path.join(publicOutput, '404.html'), 'utf8');
  const untitled = await readFile(path.join(publicOutput, 'entry/untitled-entry/index.html'), 'utf8');
  const robots = await readFile(path.join(publicOutput, 'robots.txt'), 'utf8');
  assert.deepEqual(jsonLd(index)['@graph'].map((node) => node['@type']), ['WebSite', 'Blog']);
  assert.equal(jsonLd(about)['@type'], 'AboutPage');
  assert.equal(jsonLd(page)['@type'], 'BlogPosting');
  assert.equal(jsonLd(page).datePublished, '2026-12-12T03:45:00.000Z');
  assert.equal(jsonLd(page).author.url, origin + '/about/');
  assert.ok(!('dateModified' in jsonLd(page)));
  assert.match(page, /property="og:locale" content="id_ID"/);
  assert.match(page, /name="twitter:card" content="summary_large_image"/);
  assert.match(untitled, /Catatan 12 Desember 2026, 08\.00 WIB/);
  assert.doesNotMatch(untitled, /<h1[\s>]/);
  const later = await readFile(path.join(publicOutput, 'entry/later-untitled/index.html'), 'utf8');
  assert.match(later, /Catatan 12 Desember 2026, 23\.59 WIB/);
  const paginated = await readFile(path.join(publicOutput, 'page/2/index.html'), 'utf8');
  assert.equal(jsonLd(paginated)['@type'], 'CollectionPage');
  assert.equal(jsonLd(paginated).url, origin + '/page/2/');
  const datedArchive = await readFile(path.join(publicOutput, 'archive/2026/12/12/index.html'), 'utf8');
  assert.equal(jsonLd(datedArchive)['@type'], 'CollectionPage');
  assert.doesNotMatch(datedArchive, /property="article:/);
  assert.match(robots, /Sitemap: https:\/\/gita-diary\.invalid\/sitemap\.xml/);
  assert.ok(sitemap.includes(origin + '/about/'));
  assert.match(notFound, /noindex,nofollow/);
  assert.doesNotMatch(notFound, /application\/ld\+json|property="og:|rel="canonical"/);
  for (const [html, file] of [[index, 'site.png'], [page, 'entry-approved-entry.png']]) {
    assert.ok(html.includes(origin + '/share/' + file));
    const png = await readFile(path.join(publicOutput, 'share', file));
    assert.equal(png.subarray(0, 8).toString('hex'), '89504e470d0a1a0a');
    assert.deepEqual([png.readUInt32BE(16), png.readUInt32BE(20)], [1200, 630]);
  }
  await assertXml(feed);
  await assertXml(sitemap);

  assert.deepEqual(await snapshot(publishedBaseline), baselineBefore, 'the public-shaped test never changes the real published baseline');
  assert.deepEqual(await snapshot(cloudflareOutput), cloudflareBefore, 'the public-shaped test never changes Cloudflare output');

  const previousCard = await readFile(path.join(publicOutput, 'share/entry-approved-entry.png'));
  const revised = { ...publicEntry, title: 'Judul hasil revisi', content: 'Teks hasil revisi.' };
  await build('astro.config.public-test.mjs', [revised], publicBuildDir, publicCacheDir);
  const revisedPage = await readFile(path.join(publicOutput, 'entry/approved-entry/index.html'), 'utf8');
  assert.equal(jsonLd(revisedPage).headline, revised.title);
  assert.equal(jsonLd(revisedPage).datePublished, jsonLd(page).datePublished);
  assert.equal(jsonLd(revisedPage).url, jsonLd(page).url);
  assert.doesNotMatch(await readTree(publicOutput), /Catatan yang disetujui|Ini tulisan yang sudah disetujui/);
  assert.notDeepEqual(await readFile(path.join(publicOutput, 'share/entry-approved-entry.png')), previousCard);
  await assert.rejects(access(path.join(publicOutput, 'share/entry-untitled-entry.png')), { code: 'ENOENT' });

  await build('astro.config.public-test.mjs', [], publicBuildDir, publicCacheDir);
  const emptyFeed = await readFile(path.join(publicOutput, 'rss.xml'), 'utf8');
  const emptySitemap = await readFile(path.join(publicOutput, 'sitemap.xml'), 'utf8');
  assert.match(emptyFeed, /<rss version="2\.0"/);
  assert.doesNotMatch(emptyFeed, /<item>/);
  assert.doesNotMatch(emptySitemap, /\/entry\//);
  assert.match(emptySitemap, /https:\/\/gita-diary\.invalid\/archive\//);

  ownsPrivateOutput = true;
  ownsCaches[1] = true;
  await build('astro.config.private-test.mjs', previewEntries, privateBuildDir, privateCacheDir);
  const privatePage = await readFile(path.join(privateOutput, 'entry', previewEntry.id, 'index.html'), 'utf8');
  assert.match(privatePage, /<meta name="robots" content="noindex,nofollow"/);
  assert.doesNotMatch(privatePage, /rel="canonical"|property="og:url"|application\/rss\+xml|https:\/\/gita-diary\.invalid/);
  await assert.rejects(access(path.join(privateOutput, 'rss.xml')), { code: 'ENOENT' });
  await assert.rejects(access(path.join(privateOutput, 'sitemap.xml')), { code: 'ENOENT' });
  await assert.rejects(access(path.join(privateOutput, 'share')), { code: 'ENOENT' });
  await assert.rejects(access(path.join(privateOutput, 'robots.txt')), { code: 'ENOENT' });
  assert.match(privatePage, /PRIVATE-CONTENT-TICKET-09/);
  assert.doesNotMatch(privatePage, /PRIVATE-PROPERTY-TICKET-09/);

  ownsPlaceholderOutput = true;
  ownsCaches[2] = true;
  await build('astro.config.placeholder-test.mjs', [], placeholderBuildDir, placeholderCacheDir);
  const placeholderPage = await readFile(path.join(placeholderOutput, 'index.html'), 'utf8');
  assert.match(await readFile(path.join(root, 'astro.config.mjs'), 'utf8'), /GITA_DIARY_BUILD_MODE': JSON\.stringify\('placeholder'\)/);
  assert.match(placeholderPage, /<meta name="robots" content="noindex,nofollow"/);
  assert.doesNotMatch(placeholderPage, /rel="canonical"|application\/rss\+xml|https:\/\/gita-diary\.invalid/);
  await assert.rejects(access(path.join(placeholderOutput, 'rss.xml')), { code: 'ENOENT' });
  await assert.rejects(access(path.join(placeholderOutput, 'sitemap.xml')), { code: 'ENOENT' });

  await assert.rejects(access(path.join(placeholderOutput, 'share')), { code: 'ENOENT' });
  await assert.rejects(access(path.join(placeholderOutput, 'robots.txt')), { code: 'ENOENT' });
  console.log('RSS, sitemap, metadata, and private-preview discoverability checks passed.');
} finally {
  if (ownsPublicOutput) await rm(publicOutput, { recursive: true, force: true });
  if (ownsPrivateOutput) await rm(privateOutput, { recursive: true, force: true });
  if (ownsPlaceholderOutput) await rm(placeholderOutput, { recursive: true, force: true });
  await Promise.all(cachePaths.map((cache, index) => ownsCaches[index] ? rm(cache, { recursive: true, force: true }) : undefined));
}
