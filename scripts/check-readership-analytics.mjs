import assert from 'node:assert/strict';
import {
	createCloudflareReadershipSource,
	createDailyReadershipReport,
	createNotionAnalyticsReportWriter,
} from '../publisher/readership-analytics.mjs';
import { createPilotWriter } from '../publisher/pilot-writes.mjs';

const aggregate = {
	dailyPageViews: 12,
	weeklyUniqueVisitors: 8,
	viewsPerEntry: {
		'00000000-0000-4000-8000-000000000011': 7,
		'00000000-0000-4000-8000-000000000012': 5,
	},
	countries: { ID: 6, SG: 2 },
};

const observed = [];
const readAggregates = async (range) => {
	observed.push(range);
	return aggregate;
};

const atWibMorning = new Date('2026-12-12T23:00:00.000Z');
const writes = [];
const report = await createDailyReadershipReport({
	now: atWibMorning,
	readAggregates,
	writeReport: async (value) => writes.push(value),
});
assert.deepEqual(report.day, '2026-12-12');
assert.deepEqual(report.week, { start: '2026-12-06', end: '2026-12-12' });
assert.deepEqual(observed[0], { day: '2026-12-12', week: { start: '2026-12-06', end: '2026-12-12' } });
assert.equal(report.metrics.dailyPageViews, 12);
assert.deepEqual(report.metrics.viewsPerEntry, {
	'00000000-0000-4000-8000-000000000011': 7,
	'00000000-0000-4000-8000-000000000012': 5,
});
assert.deepEqual(report.metrics.countries, { ID: 6, SG: 2 });
assert.equal(report.labels.weeklyUniqueVisitors, 'Perkiraan pengunjung unik (agregat)');

const monthBoundary = await createDailyReadershipReport({
	now: new Date('2027-01-01T23:00:00.000Z'),
	readAggregates: async () => aggregate,
	writeReport: async () => {},
});
assert.deepEqual(monthBoundary.day, '2027-01-01');
assert.deepEqual(monthBoundary.week, { start: '2026-12-26', end: '2027-01-01' });

const unavailable = await createDailyReadershipReport({
	now: atWibMorning,
	readAggregates: async () => { throw new Error('source unavailable'); },
	writeReport: async () => {},
});
assert.deepEqual(unavailable.metrics, {
	dailyPageViews: null, weeklyUniqueVisitors: null, viewsPerEntry: null, countries: null,
});
assert.equal(unavailable.labels.dailyPageViews, 'Tidak tersedia');

await assert.rejects(() => createDailyReadershipReport({
	now: atWibMorning,
	readAggregates: async () => aggregate,
	writeReport: async () => { throw new Error('report write failed'); },
}), /report write failed/);

const unsafe = await createDailyReadershipReport({
	now: atWibMorning,
	readAggregates: async () => ({ ...aggregate, countries: { '192.0.2.1': 1 } }),
	writeReport: async () => {},
});
assert.equal(unsafe.metrics.countries, null);

const repeated = [];
for (let run = 0; run < 2; run += 1) {
	await createDailyReadershipReport({
		now: atWibMorning,
		readAggregates: async () => aggregate,
		writeReport: async (value) => repeated.push(value),
	});
}
assert.deepEqual(repeated[0], repeated[1]);
assert.equal(writes.length, 1);

const cloudflareRequests = [];
const source = createCloudflareReadershipSource({
	zoneTag: 'a'.repeat(32),
	hostname: 'diary.example.test',
	apiToken: 'synthetic-cloudflare-token',
	request: async (url, options) => {
		cloudflareRequests.push({ url, ...options, body: JSON.parse(options.body) });
		return Response.json({ data: { viewer: { zones: [{ zoneTag: 'a'.repeat(32), groups: [
			{ sum: { pageViews: 4, countryMap: [{ requests: 4, clientCountryName: 'ID' }] } },
			{ sum: { pageViews: 8, countryMap: [
				{ requests: 2, clientCountryName: 'ID' }, { requests: 6, clientCountryName: 'SG' },
			] } },
		] }] } } });
	},
});
const cloudAggregates = await source({ day: '2027-01-01' });
assert.deepEqual(cloudAggregates, {
	dailyPageViews: 12,
	weeklyUniqueVisitors: null,
	viewsPerEntry: null,
	countries: { ID: 6, SG: 6 },
});
assert.equal(cloudflareRequests[0].url, 'https://api.cloudflare.com/client/v4/graphql');
assert.equal(cloudflareRequests[0].headers.Authorization, 'Bearer synthetic-cloudflare-token');
assert.deepEqual(cloudflareRequests[0].body.variables.filter, {
	datetime_geq: '2026-12-31T17:00:00.000Z',
	datetime_lt: '2027-01-01T17:00:00.000Z',
	clientRequestHTTPHost: 'diary.example.test',
	requestSource: 'eyeball',
});
assert.match(cloudflareRequests[0].body.query, /httpRequests1mGroups[\s\S]*pageViews/);
assert.doesNotMatch(cloudflareRequests[0].body.query, /clientIP|clientRequestQuery|userAgent|clientRequestPath/);

const mismatchedZoneSource = createCloudflareReadershipSource({
	zoneTag: 'c'.repeat(32), hostname: 'diary.example.test', apiToken: 'synthetic-token',
	request: async () => Response.json({ data: { viewer: { zones: [{ zoneTag: 'd'.repeat(32), groups: [] }] } } }),
});
await assert.rejects(mismatchedZoneSource({ day: '2027-01-01' }), /zone did not match/);
const missingZoneSource = createCloudflareReadershipSource({
	zoneTag: 'c'.repeat(32), hostname: 'diary.example.test', apiToken: 'synthetic-token',
	request: async () => Response.json({ data: { viewer: { zones: [] } } }),
});
await assert.rejects(missingZoneSource({ day: '2027-01-01' }), /data unavailable/);

const unavailableSource = createCloudflareReadershipSource({
	zoneTag: 'b'.repeat(32),
	hostname: 'diary.example.test',
	apiToken: 'synthetic-cloudflare-token',
	request: async () => Response.json({ errors: [{ message: 'dataset unavailable' }] }),
});
const unavailableProviderReport = await createDailyReadershipReport({
	now: atWibMorning,
	readAggregates: unavailableSource,
	writeReport: async () => {},
});
assert.deepEqual(unavailableProviderReport.metrics, {
	dailyPageViews: null,
	weeklyUniqueVisitors: null,
	viewsPerEntry: null,
	countries: null,
});

const notionCalls = [];
const reportPages = {
	'2026-12-12': '00000000-0000-4000-8000-000000000002',
	'2026-12-14': '00000000-0000-4000-8000-000000000003',
};
const notionWriters = new Map(Object.entries(reportPages).map(([day, pageId], index) => [day, createPilotWriter({
	feedback: { pageId: `00000000-0000-4000-8000-00000000000${index + 4}`, token: `synthetic-feedback-${day}` },
	analytics: { pageId, token: `synthetic-analytics-${day}` },
	request: async (url, options) => {
		notionCalls.push({ url, ...options, body: JSON.parse(options.body) });
		return new Response(null, { status: 200 });
	},
})]));
const reportWriter = createNotionAnalyticsReportWriter({
	resolveTarget: (report) => reportPages[report.day]
		? { writer: notionWriters.get(report.day), pageId: reportPages[report.day] }
		: null,
});
const endToEnd = await createDailyReadershipReport({ now: atWibMorning, readAggregates: source, writeReport: reportWriter });
assert.equal(endToEnd.metrics.dailyPageViews, 12);
assert.equal(endToEnd.metrics.weeklyUniqueVisitors, null);
assert.equal(notionCalls.length, 1);
assert.equal(notionCalls[0].url, 'https://api.notion.com/v1/pages/' + reportPages['2026-12-12']);
assert.deepEqual(Object.keys(notionCalls[0].body.properties).sort(), [
	'Approximate Countries', 'Daily Page Views', 'Estimated Weekly Unique Visitors', 'Views per Entry',
].sort());
assert.equal(notionCalls[0].headers.Authorization, 'Bearer synthetic-analytics-2026-12-12');

const nextDay = await createDailyReadershipReport({
	now: new Date('2026-12-14T23:00:00.000Z'),
	readAggregates: async () => ({ ...aggregate, viewsPerEntry: { '00000000-0000-4000-8000-000000000099': 7 } }),
	writeReport: reportWriter,
});
assert.equal(nextDay.day, '2026-12-14');
assert.deepEqual(JSON.parse(notionCalls[1].body.properties['Views per Entry'].rich_text[0].text.content), {
	'00000000-0000-4000-8000-000000000099': 7,
});
await createDailyReadershipReport({ now: atWibMorning, readAggregates: source, writeReport: reportWriter });
assert.deepEqual(notionCalls.map(({ url }) => url), [
	'https://api.notion.com/v1/pages/' + reportPages['2026-12-12'],
	'https://api.notion.com/v1/pages/' + reportPages['2026-12-14'],
	'https://api.notion.com/v1/pages/' + reportPages['2026-12-12'],
]);
assert.equal(notionCalls[2].headers.Authorization, 'Bearer synthetic-analytics-2026-12-12');
const missingTargetWriter = createNotionAnalyticsReportWriter({ resolveTarget: () => null });
await assert.rejects(createDailyReadershipReport({
	now: atWibMorning, readAggregates: async () => aggregate, writeReport: missingTargetWriter,
}), /target is not configured/);
const pathKeyReport = await createDailyReadershipReport({
	now: atWibMorning,
	readAggregates: async () => ({ ...aggregate, viewsPerEntry: { '/entry/private-id': 1 } }),
	writeReport: async () => {},
});
assert.equal(pathKeyReport.metrics.viewsPerEntry, null);
console.log('Readership analytics report checks passed');
