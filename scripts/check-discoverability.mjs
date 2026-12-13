import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { access, mkdir, readFile, readdir, rm, rmdir, writeFile } from 'node:fs/promises';
import path from 'node:path';

const root = process.cwd();
const local = path.join(root, '.local');
const publicFixture = path.join(local, 'published-entries.json');
const previewFixture = path.join(local, 'entries.json');
const cloudflareDirectory = path.join(root, '.cloudflare');
const astroDirectory = path.join(root, '.astro');
const publicOutput = path.join(cloudflareDirectory, 'output/v1/workers/default/assets');
const privateOutput = path.join(local, 'builds', 'ticket-09-private');
const publicEntry = {
  id: 'approved-entry', title: 'Catatan yang disetujui', content: 'Ini tulisan yang sudah disetujui.',
  publishedAt: '2026-12-12T10:45:00+07:00',
};
const untitledEntry = {
  id: 'untitled-entry', content: 'Kalimat pembuka tanpa judul, tetap punya alamat permanen.',
  publishedAt: '2026-12-12T08:00:00+07:00',
};
const previewEntry = {
  id: 'private-preview', title: 'DRAFT-MARKER-TICKET-09', content: 'PRIVATE-CONTENT-TICKET-09',
  publishedAt: '2026-12-13T10:45:00+07:00', privateProperty: 'PRIVATE-PROPERTY-TICKET-09',
};
let createdPublicFixture = false;
let createdPreviewFixture = false;
let createdCloudflare = false;
let createdAstro = false;

async function build(config, extraEnv = {}) {
  await new Promise((resolve, reject) => {
    const child = spawn('npm', ['run', 'build', '--', '--config', config], {
      cwd: root, env: { ...process.env, ...extraEnv }, stdio: 'inherit',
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

try {
  await assert.rejects(access(publicFixture), { code: 'ENOENT' }, 'test does not overwrite a published fixture');
  await assert.rejects(access(previewFixture), { code: 'ENOENT' }, 'test does not overwrite a private preview fixture');
  await assert.rejects(access(privateOutput), { code: 'ENOENT' }, 'test does not overwrite an existing private build');
  await assert.rejects(access(cloudflareDirectory), { code: 'ENOENT' }, 'test does not overwrite existing Cloudflare state or build output');
  await assert.rejects(access(astroDirectory), { code: 'ENOENT' }, 'test does not overwrite existing generated Astro state');
  createdCloudflare = true;
  createdAstro = true;
  await mkdir(local, { recursive: true });
  await writeFile(publicFixture, JSON.stringify([publicEntry, untitledEntry]), { flag: 'wx' });
  createdPublicFixture = true;
  await writeFile(previewFixture, JSON.stringify([publicEntry, previewEntry]), { flag: 'wx' });
  createdPreviewFixture = true;

  await build('astro.config.public-test.mjs');
  const feed = await readFile(path.join(publicOutput, 'rss.xml'), 'utf8');
  const sitemap = await readFile(path.join(publicOutput, 'sitemap.xml'), 'utf8');
  const page = await readFile(path.join(publicOutput, 'entry', publicEntry.id, 'index.html'), 'utf8');
  assert.match(feed, /<rss version="2\.0"/);
  assert.match(feed, /<title>Catatan yang disetujui<\/title>/);
  assert.match(feed, /<link>https:\/\/gita-diary\.invalid\/entry\/approved-entry\/<\/link>/);
  assert.match(feed, /<pubDate>Sat, 12 Dec 2026 03:45:00 GMT<\/pubDate>/);
  assert.match(feed, /<title>Kalimat pembuka tanpa judul, tetap punya alamat permanen\.<\/title>/);
  assert.match(sitemap, /https:\/\/gita-diary\.invalid\/entry\/approved-entry\//);
  assert.match(sitemap, /https:\/\/gita-diary\.invalid\/entry\/untitled-entry\//);
  assert.match(sitemap, /<lastmod>2026-12-12T03:45:00\.000Z<\/lastmod>/);
  assert.doesNotMatch(feed + sitemap + page, /PRIVATE-(?:CONTENT|PROPERTY)-TICKET-09|DRAFT-MARKER-TICKET-09/);
  const allPublicArtifacts = await readTree(publicOutput);
  assert.doesNotMatch(allPublicArtifacts, /PRIVATE-(?:CONTENT|PROPERTY)-TICKET-09|DRAFT-MARKER-TICKET-09|NOTION_API_KEY/);
  assert.match(page, /<meta name="robots" content="index,follow"/);
  assert.match(page, /<link rel="canonical" href="https:\/\/gita-diary\.invalid\/entry\/approved-entry\/"/);
  assert.match(page, /property="og:url" content="https:\/\/gita-diary\.invalid\/entry\/approved-entry\/"/);
  assert.match(page, /Catatan yang disetujui/);
  assert.match(page, /<meta property="og:description" content="Ini tulisan yang sudah disetujui\."/);

  for (const xml of [feed, sitemap]) {
    const result = await new Promise((resolve, reject) => {
      const xmlValidation = spawn('python3', ['-c', 'import sys, xml.etree.ElementTree as ET; ET.fromstring(sys.stdin.read())']);
      let stderr = '';
      xmlValidation.stderr.on('data', (chunk) => { stderr += chunk; });
      xmlValidation.on('exit', (code) => resolve({ code, stderr }));
      xmlValidation.on('error', reject);
      xmlValidation.stdin.end(xml);
    });
    assert.equal(result.code, 0, `an independent XML consumer parses the artifact: ${result.stderr}`);
  }

  await writeFile(publicFixture, '[]');
  await build('astro.config.public-test.mjs');
  const emptyFeed = await readFile(path.join(publicOutput, 'rss.xml'), 'utf8');
  const emptySitemap = await readFile(path.join(publicOutput, 'sitemap.xml'), 'utf8');
  assert.match(emptyFeed, /<rss version="2\.0"/);
  assert.doesNotMatch(emptyFeed, /<item>/);
  assert.doesNotMatch(emptySitemap, /\/entry\//);
  assert.match(emptySitemap, /https:\/\/gita-diary\.invalid\/archive\//);

  await build('astro.config.private.mjs', { GITA_DIARY_BUILD_DIR: '.local/builds/ticket-09-private' });
  const privatePage = await readFile(path.join(privateOutput, 'entry', previewEntry.id, 'index.html'), 'utf8');
  assert.match(privatePage, /<meta name="robots" content="noindex,nofollow"/);
  assert.doesNotMatch(privatePage, /rel="canonical"|property="og:url"/);
  assert.doesNotMatch(privatePage, /application\/rss\+xml|https:\/\/gita-diary\.invalid/);
  await assert.rejects(access(path.join(privateOutput, 'rss.xml')), { code: 'ENOENT' });
  await assert.rejects(access(path.join(privateOutput, 'sitemap.xml')), { code: 'ENOENT' });
  assert.match(privatePage, /PRIVATE-CONTENT-TICKET-09/);
  assert.doesNotMatch(privatePage, /PRIVATE-PROPERTY-TICKET-09/);

  await build('astro.config.mjs');
  const placeholderPage = await readFile(path.join(publicOutput, 'index.html'), 'utf8');
  assert.match(placeholderPage, /<meta name="robots" content="noindex,nofollow"/);
  assert.doesNotMatch(placeholderPage, /rel="canonical"|application\/rss\+xml/);
  await assert.rejects(access(path.join(publicOutput, 'rss.xml')), { code: 'ENOENT' });
  await assert.rejects(access(path.join(publicOutput, 'sitemap.xml')), { code: 'ENOENT' });
  console.log('RSS, sitemap, metadata, and private-preview discoverability checks passed.');
} finally {
  if (createdCloudflare) await rm(cloudflareDirectory, { recursive: true, force: true });
  if (createdAstro) await rm(astroDirectory, { recursive: true, force: true });
  await rm(privateOutput, { recursive: true, force: true });
  if (createdPreviewFixture) await rm(previewFixture, { force: true });
  if (createdPublicFixture) await rm(publicFixture, { force: true });
  await rmdir(path.join(local, 'builds')).catch(() => {});
  await rmdir(local).catch(() => {});
}
