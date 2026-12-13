import assert from 'node:assert/strict';
import { createDailyReadershipReport } from '../publisher/readership-analytics.mjs';

const aggregate = {
	dailyPageViews: 12,
	weeklyUniqueVisitors: 8,
	viewsPerEntry: { '/entry/a1': 7, '/entry/b2': 5 },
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
assert.deepEqual(report.metrics.viewsPerEntry, { '/entry/a1': 7, '/entry/b2': 5 });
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
console.log('Readership analytics report checks passed');
