import { pathToFileURL } from 'node:url';
import { probeAnalytics, readBlogAggregate } from './probe-private-analytics.mjs';

const NOTION = 'https://api.notion.com/v1';
const EXPECTED_SCHEMA = Object.freeze({
  'Laporan': 'title', 'Hari WIB': 'date', 'Estimasi akses halaman': 'number',
  'Asal permintaan': 'rich_text', 'Status sumber': 'select',
});
const UUID = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
const DAY = /^\d{4}-\d{2}-\d{2}$/;
const DAY_MS = 86_400_000;
const WIB_OFFSET = 7 * 3_600_000;
const firstPublicDay = '2026-12-13';

export function previousWibDay(now) {
  return new Date(now.getTime() + WIB_OFFSET - DAY_MS).toISOString().slice(0, 10);
}

function summarize(groups) {
  let total = 0;
  const country = new Map();
  for (const { count, dimensions } of groups) {
    total += count;
    if (!Number.isSafeInteger(total)) return null;
    const code = dimensions.clientCountryName;
    if (/^[A-Z]{2}$/.test(code)) country.set(code, (country.get(code) ?? 0) + count);
  }
  const origin = [...country.entries()].sort(([a, x], [b, y]) => y - x || a.localeCompare(b))
    .slice(0, 20).map(([code, n]) => `${code}: ${n}`).join(', ');
  return { total, origin };
}

export function manualWindow(now) {
  const block = 7_200_000;
  const until = Math.floor((now.getTime() + WIB_OFFSET - 300_000) / block) * block - WIB_OFFSET;
  const start = new Date(until - block), end = new Date(until);
  const label = d => new Date(d.getTime() + WIB_OFFSET).toISOString().slice(0,16).replace('T',' ');
  return { start, end, title: `Uji manual · ${label(start)} sampai ${label(end)} WIB` };
}

export async function collectReport(day, readWindow) {
  if (!DAY.test(day)) throw new Error('invalid-report-date');
  const from = Date.parse(day + 'T00:00:00Z') - WIB_OFFSET;
  const all = [];
  // Twelve bounded, nonoverlapping windows avoid oversized plan-specific queries.
  for (let i = 0; i < 12; ++i) {
    const start = new Date(from + i * 7_200_000), end = new Date(from + (i + 1) * 7_200_000);
    const result = await readWindow({ start, end });
    if (!Array.isArray(result?.groups)) return null;
    all.push(...result.groups);
  }
  return summarize(all);
}

export function createNotionReports({ source, token, request = fetch }) {
  if (!UUID.test(source ?? '') || !token || /\s/.test(token)) throw new Error('missing-notion-config');
  const isOwnRow = p => p?.object === 'page' && UUID.test(p.id) &&
    p.parent?.type === 'data_source_id' && p.parent.data_source_id?.toLowerCase() === source.toLowerCase() && !p.archived && !p.in_trash;
  const rich = content => [{ type: 'text', text: { content } }];
  async function send(path, method = 'GET', body) {
    let response;
    try {
      response = await request(NOTION + path, {
        method, redirect: 'error', signal: AbortSignal.timeout(12_000),
        headers: { Authorization: 'Bearer ' + token, 'Notion-Version': '2026-03-11', 'Content-Type': 'application/json' },
        ...(body ? { body: JSON.stringify(body) } : {}),
      });
    } catch { throw new Error('notion-transport-unavailable'); }
    if ([401, 403, 404].includes(response.status)) throw new Error('notion-access-denied');
    if (!response.ok) throw new Error('notion-operation-failed');
    try { return await response.json(); } catch { throw new Error('invalid-notion-response'); }
  }
  async function check() {
    const db = await send('/data_sources/' + source);
    const name = db.title?.map(t => t.plain_text ?? t.text?.content ?? '').join('');
    if (db.object !== 'data_source' || db.id?.toLowerCase() !== source.toLowerCase() ||
      name !== 'Analitik Catatan Gita (Privat)' || db.archived || db.in_trash ||
      !Object.entries(EXPECTED_SCHEMA).every(([name, type]) => db.properties?.[name]?.type === type)) {
      throw new Error('unexpected-notion-destination');
    }
  }
  async function lookup(day, smokeTitle) {
    const view = await send('/data_sources/' + source + '/query', 'POST',
      { page_size: 2, filter: smokeTitle ? { property: 'Laporan', title: { equals: smokeTitle } }
        : { property: 'Hari WIB', date: { equals: day } } });
    if (view.has_more !== false || !Array.isArray(view.results) || view.results.length > 1 || !view.results.every(isOwnRow)) {
      throw new Error('ambiguous-notion-destination');
    }
    const row = view.results[0];
    if (smokeTitle && row && row.properties?.['Hari WIB']?.date !== null) throw new Error('ambiguous-notion-destination');
    return row;
  }
  async function write(day, report, { smokeTitle } = {}) {
    if (smokeTitle && (!/^Uji manual · [0-9 :-]+ sampai [0-9 :-]+ WIB$/.test(smokeTitle) || !report)) throw new Error('invalid-smoke');
    const existing = await lookup(day, smokeTitle);
    // Keep a verified tally if the subsequent source read is unavailable.
    if (!report && existing?.properties?.['Status sumber']?.select?.name === 'Terverifikasi') return 'unchanged';
    const properties = {
      'Estimasi akses halaman': { number: report?.total ?? null },
      'Asal permintaan': { rich_text: report?.origin ? rich(report.origin) : [] },
      'Status sumber': { select: { name: report ? 'Terverifikasi' : 'Tidak tersedia' } },
    };
    let page;
    if (existing) {
      page = await send('/pages/' + existing.id, 'PATCH', { properties });
    } else {
      page = await send('/pages', 'POST', {
        parent: { type: 'data_source_id', data_source_id: source },
        properties: { ...properties, Laporan: { title: rich(smokeTitle ?? day) },
          ...(!smokeTitle ? { 'Hari WIB': { date: { start: day } } } : {}) },
      });
    }
    const dateMatches = smokeTitle ? page.properties?.['Hari WIB']?.date === null &&
      page.properties?.Laporan?.title?.map(t => t.plain_text ?? t.text?.content ?? '').join('') === smokeTitle
      : page.properties?.['Hari WIB']?.date?.start === day;
    if (!isOwnRow(page) || !dateMatches ||
      page.properties?.['Status sumber']?.select?.name !== properties['Status sumber'].select.name ||
      page.properties?.['Estimasi akses halaman']?.number !== properties['Estimasi akses halaman'].number) {
      throw new Error('notion-write-unverified');
    }
    return smokeTitle ? 'manual-test-row-verified' : report ? 'report-saved' : 'source-unavailable-recorded';
  }
  return { check, lookup, write };
}

export async function publishAnalyticsDay({ day, notion, readWindow }) {
  const existing = await notion.lookup(day);
  if (existing?.properties?.['Status sumber']?.select?.name === 'Terverifikasi') {
    return ['report-already-verified', false];
  }
  const report = await collectReport(day, readWindow);
  return [await notion.write(day, report), !report];
}

const safeErrors = new Set(['missing-notion-config','notion-transport-unavailable','notion-access-denied','notion-operation-failed',
  'invalid-notion-response','unexpected-notion-destination','ambiguous-notion-destination','notion-write-unverified','missing-analytics-config']);
async function main() {
  const { env } = process;
  const notion = createNotionReports({ source: env.DIARY_REPORT_NOTION_SOURCE, token: env.DIARY_REPORT_NOTION_TOKEN });
  const cloudflare = { zone: env.DIARY_PROBE_ZONE_ID, token: env.DIARY_PROBE_TOKEN };
  await notion.check();
  if (!/^[a-f0-9]{32}$/i.test(cloudflare.zone ?? '') || !cloudflare.token || /\s/.test(cloudflare.token)) throw new Error('missing-analytics-config');
  const now = new Date();
  const day = previousWibDay(now);
  if (env.DIARY_REPORT_SMOKE_TEST === 'true') {
    if (env.GITHUB_EVENT_NAME !== 'workflow_dispatch') throw new Error('invalid-smoke');
    const { title, start, end } = manualWindow(now);
    const read = await readBlogAggregate({ ...cloudflare, start, end });
    if (!Array.isArray(read?.groups)) return ['manual-source-unavailable', true];
    return [await notion.write(day, summarize(read.groups), { smokeTitle: title }), false];
  }
  if (env.DIARY_REPORT_VERIFY_ONLY === 'true') {
    await notion.lookup(day);
    const result = await probeAnalytics(cloudflare);
    if (!result.startsWith('verified-')) return ['analytics-' + result, true];
    return ['private-destinations-verified', false];
  }
  if (env.DIARY_REPORT_VERIFY_ONLY !== 'false') throw new Error('invalid-run-mode');
  if (day < firstPublicDay) return ['first-complete-day-not-ready', false];
  return publishAnalyticsDay({ day, notion, readWindow: options => readBlogAggregate({ ...cloudflare, ...options }) });
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    const [status, failed] = await main();
    console.log('Private analytics report: ' + status);
    if (failed) process.exitCode = 1;
  } catch (e) {
    console.error('Private analytics report: ' + (safeErrors.has(e?.message) ? e.message : 'failed'));
    process.exitCode = 1;
  }
}
