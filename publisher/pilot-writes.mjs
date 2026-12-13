const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const field = (value) => ({ rich_text: value === null ? [] : [{ type: 'text', text: { content: value } }] });
const count = (value) => Number.isSafeInteger(value) && value >= 0;
const record = (value) => value !== null && typeof value === 'object' && Object.getPrototypeOf(value) === Object.prototype;
const exact = (value, keys) => record(value) &&
	Object.keys(value).length === keys.length && keys.every((key) => Object.hasOwn(value, key));
const rejected = () => new Error('Pilot write rejected');

function aggregate(value, format) {
	if (value === null) return field(null);
	if (!record(value)) throw rejected();
	const pairs = Object.entries(value);
	if (!pairs.every(([key, total]) => format.test(key) && count(total))) throw rejected();
	const serialized = JSON.stringify(value);
	if (serialized.length > 2000) throw rejected();
	return field(serialized);
}

function feedbackProperties(values) {
	if (!exact(values, ['feedback']) || typeof values.feedback !== 'string' ||
		!values.feedback.trim() || values.feedback.length > 2000) throw rejected();
	return { 'Validation Feedback': field(values.feedback) };
}

function analyticsProperties(values) {
	if (!exact(values, ['dailyPageViews', 'weeklyUniqueVisitors', 'viewsPerEntry', 'countries']) ||
		![values.dailyPageViews, values.weeklyUniqueVisitors].every((value) => value === null || count(value))) {
		throw rejected();
	}
	return {
		'Daily Page Views': { number: values.dailyPageViews },
		'Estimated Weekly Unique Visitors': { number: values.weeklyUniqueVisitors },
		'Views per Entry': aggregate(values.viewsPerEntry, uuid),
		'Approximate Countries': aggregate(values.countries, /^[A-Z]{2}$/),
	};
}

// Offline-verifiable boundary for seeded pilot rows. No production call site or default credentials.
export function createPilotWriter({ feedback, analytics, request = globalThis.fetch }) {
	const target = (candidate) => exact(candidate, ['pageId', 'token']) &&
		typeof candidate.pageId === 'string' && uuid.test(candidate.pageId) &&
		typeof candidate.token === 'string' && candidate.token.length > 0 &&
		!/\s/.test(candidate.token);
	if (!target(feedback) || !target(analytics) || typeof request !== 'function' ||
		feedback.pageId === analytics.pageId || feedback.token === analytics.token) {
		throw new Error('Invalid pilot writer configuration');
	}
	const targets = new Map([
		['feedback', { ...feedback, properties: feedbackProperties }],
		['analytics', { ...analytics, properties: analyticsProperties }],
	]);
	return {
		async write(operation) {
			if (!exact(operation, ['kind', 'pageId', 'values'])) throw rejected();
			const selected = targets.get(operation.kind);
			if (!selected || selected.pageId !== operation.pageId) throw rejected();
			const properties = selected.properties(operation.values);
			const response = await request('https://api.notion.com/v1/pages/' + selected.pageId, {
				method: 'PATCH',
				redirect: 'error',
				signal: AbortSignal.timeout(10000),
				headers: {
					Authorization: 'Bearer ' + selected.token,
					'Notion-Version': '2026-03-11',
					'Content-Type': 'application/json',
				},
				body: JSON.stringify({ properties }),
			}).catch(() => { throw new Error('Notion write could not be verified'); });
			if (!response.ok) throw new Error('Notion write failed (HTTP ' + response.status + ')');
		},
	};
}
