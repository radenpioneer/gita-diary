const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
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

const graphQlEndpoint = 'https://api.cloudflare.com/client/v4/graphql';
const cloudflareQuery = `query DailyPageViews($zoneTag: string!, $filter: filter) {
	viewer {
		zones(filter: { zoneTag: $zoneTag }) {
			zoneTag
			groups: httpRequests1mGroups(limit: 5000, filter: $filter) {
				dimensions { datetimeFiveMinutes }
				sum {
					pageViews
					countryMap { requests clientCountryName }
				}
			}
		}
	}
}`;

function utcForWibMidnight(day) {
	const [year, month, date] = day.split('-').map(Number);
	return new Date(Date.UTC(year, month - 1, date) - 7 * 60 * 60 * 1000).toISOString();
}

function checkedCloudflareGroups(payload) {
	const zones = payload?.data?.viewer?.zones;
	if (!Array.isArray(zones) || zones.length !== 1 || !Array.isArray(zones[0]?.groups)) {
		throw new Error('Cloudflare aggregate data unavailable');
	}
	return zones[0];
}

function checkedGroups(groups) {
	if (groups.length >= 5000) throw new Error('Cloudflare aggregate result may be truncated');
	return groups;
}

// Requests only zone aggregates. Raw events and IP fields are never requested.
export function createCloudflareReadershipSource({ zoneTag, hostname, apiToken, request = globalThis.fetch }) {
	const hostIsValid = typeof hostname === 'string' && /^[a-z0-9.-]+$/i.test(hostname) &&
		!hostname.startsWith('.') && !hostname.endsWith('.') && !hostname.includes('..');
	if (typeof zoneTag !== 'string' || !/^[a-f0-9]{32}$/i.test(zoneTag) || !hostIsValid ||
		typeof apiToken !== 'string' || !apiToken || /\s/.test(apiToken) ||
		typeof request !== 'function') {
		throw new Error('Invalid Cloudflare analytics source configuration');
	}
	return async ({ day }) => {
		const start = utcForWibMidnight(day);
		const end = utcForWibMidnight(shiftDay(day, 1));
		const response = await request(graphQlEndpoint, {
			method: 'POST',
			redirect: 'error',
			signal: AbortSignal.timeout(10000),
			headers: {
				Authorization: `Bearer ${apiToken}`,
				Accept: 'application/json',
				'Content-Type': 'application/json',
			},
			body: JSON.stringify({
				query: cloudflareQuery,
				variables: {
					zoneTag,
					filter: {
						datetime_geq: start,
						datetime_lt: end,
						clientRequestHTTPHost: hostname,
						requestSource: 'eyeball',
					},
				},
			}),
		}).catch(() => { throw new Error('Cloudflare aggregate request could not be verified'); });
		if (!response.ok) throw new Error(`Cloudflare aggregate request failed (HTTP ${response.status})`);
		const payload = await response.json().catch(() => { throw new Error('Cloudflare aggregate response was invalid'); });
		if (payload?.errors?.length) throw new Error('Cloudflare aggregate query failed');
		const zone = checkedCloudflareGroups(payload);
		if (typeof zone.zoneTag !== 'string' || zone.zoneTag.toLowerCase() !== zoneTag.toLowerCase()) {
			throw new Error('Cloudflare aggregate zone did not match');
		}
		let dailyPageViews = 0;
		const countries = {};
		for (const group of checkedGroups(zone.groups)) {
			const pageViews = group?.sum?.pageViews;
			const countryRows = group?.sum?.countryMap;
			if (!Number.isSafeInteger(pageViews) || pageViews < 0 || !Array.isArray(countryRows)) {
				throw new Error('Cloudflare aggregate response was invalid');
			}
			dailyPageViews += pageViews;
			for (const row of countryRows) {
				if (!Number.isSafeInteger(row?.requests) || row.requests < 0) throw new Error('Cloudflare aggregate response was invalid');
				if (typeof row.clientCountryName === 'string' && /^[A-Z]{2}$/.test(row.clientCountryName)) {
					countries[row.clientCountryName] = (countries[row.clientCountryName] ?? 0) + row.requests;
				}
			}
		}
		// This rollup has exact daily pageViews. It does not expose verified per-entry views or a
		// globally distinct seven-day visitor count through this query.
		const topCountries = Object.fromEntries(Object.entries(countries)
			.sort(([countryA, countA], [countryB, countB]) => countB - countA || countryA.localeCompare(countryB))
			.slice(0, 20));
		return { dailyPageViews, weeklyUniqueVisitors: null, viewsPerEntry: null, countries: topCountries };
	};
}

// Adapt the report object to the existing exact-field allowlisted pilot writer.
export function createNotionAnalyticsReportWriter({ resolveTarget }) {
	if (typeof resolveTarget !== 'function') {
		throw new Error('Invalid private analytics report writer');
	}
	return async (report) => {
		const target = await resolveTarget(report);
		if (!target || typeof target !== 'object' || !target.writer || typeof target.writer.write !== 'function' ||
			typeof target.pageId !== 'string' || !uuid.test(target.pageId)) {
			throw new Error('Private analytics report target is not configured');
		}
		return target.writer.write({ kind: 'analytics', pageId: target.pageId, values: report.metrics });
	};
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
		viewsPerEntry: map(viewsPerEntry, (key) => uuid.test(key)),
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
			countries: metrics.countries === null ? 'Tidak tersedia' : '20 asal negara teratas (berdasarkan request)',
		},
	};
	await writeReport(report);
	return report;
}

