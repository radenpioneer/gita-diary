const DAY_MS = 24 * 60 * 60 * 1000;
const dateParts = new Intl.DateTimeFormat('en-CA', {
	timeZone: 'Asia/Jakarta', year: 'numeric', month: '2-digit', day: '2-digit',
});

function wibDay(value) {
	return dateParts.format(new Date(value));
}

function shiftDay(day, amount) {
	const [year, month, date] = day.split('-').map(Number);
	return new Date(Date.UTC(year, month - 1, date + amount)).toISOString().slice(0, 10);
}

function validCount(value) {
	return Number.isSafeInteger(value) && value >= 0;
}

function safeAggregate(metrics) {
	if (!metrics || typeof metrics !== 'object' || Array.isArray(metrics)) throw new Error('Invalid aggregate report');
	if (Object.keys(metrics).some((key) => !['dailyPageViews', 'weeklyUniqueVisitors', 'viewsPerEntry', 'countries'].includes(key))) {
		throw new Error('Invalid aggregate report');
	}
	const { dailyPageViews = null, weeklyUniqueVisitors = null, viewsPerEntry = null, countries = null } = metrics;
	if (![dailyPageViews, weeklyUniqueVisitors].every((value) => value === null || validCount(value))) {
		throw new Error('Invalid aggregate report');
	}
	const map = (value, keyCheck) => {
		if (value === null) return null;
		if (!value || typeof value !== 'object' || Array.isArray(value) ||
			Object.entries(value).length > 100 ||
			!Object.entries(value).every(([key, count]) => keyCheck(key) && validCount(count))) {
			throw new Error('Invalid aggregate report');
		}
		return Object.fromEntries(Object.entries(value).sort(([a], [b]) => a.localeCompare(b)));
	};
	return {
		dailyPageViews,
		weeklyUniqueVisitors,
		viewsPerEntry: map(viewsPerEntry, (key) => /^\/[a-z0-9/-]+$/.test(key) && key.startsWith('/entry/')),
		countries: map(countries, (key) => /^[A-Z]{2}$/.test(key)),
	};
}

// The report contains aggregate counts only. Source and writer stay injected so
// outages cannot couple reporting to the static publishing path.
export async function createDailyReadershipReport({ now = new Date(), readAggregates, writeReport }) {
	if (typeof readAggregates !== 'function' || typeof writeReport !== 'function') {
		throw new Error('Analytics source and report writer are required');
	}
	const previousDay = shiftDay(wibDay(now), -1);
	const window = { start: shiftDay(previousDay, -6), end: previousDay };
	let metrics;
	try {
		metrics = safeAggregate(await readAggregates({ day: previousDay, week: window }));
	} catch {
		metrics = safeAggregate({});
	}
	const report = {
		day: previousDay,
		week: window,
		metrics,
		labels: {
			dailyPageViews: metrics.dailyPageViews === null ? 'Tidak tersedia' : 'Tampilan halaman (agregat)',
			weeklyUniqueVisitors: metrics.weeklyUniqueVisitors === null ? 'Tidak tersedia' : 'Perkiraan pengunjung unik (agregat)',
			viewsPerEntry: metrics.viewsPerEntry === null ? 'Tidak tersedia' : 'Tampilan per entri (agregat)',
			countries: metrics.countries === null ? 'Tidak tersedia' : 'Perkiraan negara (agregat)',
		},
	};
	await writeReport(report);
	return report;
}

