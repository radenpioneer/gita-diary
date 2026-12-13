import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createPilotWriter } from '../publisher/pilot-writes.mjs';

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const api = 'https://api.notion.com/v1';
let step = 'read local configuration';

async function read(token, resource, id) {
	assert.match(id, uuid);
	verify(['pages', 'databases'].includes(resource));
	return fetch(api + '/' + resource + '/' + id, {
		redirect: 'error',
		signal: AbortSignal.timeout(10000),
		headers: { Authorization: 'Bearer ' + token, 'Notion-Version': '2026-03-11' },
	});
}

function verify(condition) {
	if (!condition) throw new Error('Unexpected result');
}

try {
	const { feedback, analytics, excluded } = JSON.parse(readFileSync(0, 'utf8'));
	verify(Array.isArray(excluded) && excluded.length >= 4);
	for (const [label, entry] of [['feedback', feedback], ['analytics', analytics]]) {
		step = label + ': missing or invalid token input';
		verify(typeof entry?.token === 'string' && entry.token.length > 0 && !/\s/.test(entry.token));
		step = label + ': invalid fixture ID';
		verify(typeof entry.pageId === 'string' && uuid.test(entry.pageId));
	}
	step = 'configuration: feedback and analytics require different tokens';
	verify(feedback.token !== analytics.token);
	step = 'configuration: pilot writer';
	const writer = createPilotWriter({
		feedback: { token: feedback.token, pageId: feedback.pageId },
		analytics: { token: analytics.token, pageId: analytics.pageId },
	});
	const before = {};
	const botIds = new Set();
	for (const [label, own, other] of [['feedback', feedback, analytics], ['analytics', analytics, feedback]]) {
		step = label + ': integration identity';
		// Use the actual bot self endpoint; never report a user object.
		const self = await fetch(api + '/users/me', {
			redirect: 'error', signal: AbortSignal.timeout(10000),
			headers: { Authorization: 'Bearer ' + own.token, 'Notion-Version': '2026-03-11' },
		});
		if (!self.ok) { step += ' (HTTP ' + self.status + ')'; verify(false); }
		const bot = await self.json();
		verify(bot.type === 'bot' && typeof bot.id === 'string' && !botIds.has(bot.id));
		botIds.add(bot.id);
		step = label + ': own seeded row';
		const row = await read(own.token, 'pages', own.pageId);
		if (!row.ok) { step += ' (HTTP ' + row.status + ')'; verify(false); }
		before[label] = (await row.json()).properties;
		verify(before[label].Title.title.map((part) => part.plain_text).join('') === own.title);
		step = label + ': cross-scope denial';
		for (const { resource, id } of [{ resource: 'pages', id: other.pageId }, ...excluded]) {
			const status = (await read(own.token, resource, id)).status;
			if (status !== 404) { step += ' (expected HTTP 404, got ' + status + ')'; verify(false); }
		}
	}
	step = 'feedback: verify untouched Draft baseline';
	verify(before.feedback.Status.select.name === 'Draft');
	step = 'feedback: permitted update and readback';
	await writer.write({ kind: 'feedback', pageId: feedback.pageId, values: { feedback: 'Synthetic check: verified by publisher boundary.' } });
	const feedbackResult = await read(feedback.token, 'pages', feedback.pageId);
	verify(feedbackResult.ok);
	const checked = (await feedbackResult.json()).properties;
	verify(checked['Validation Feedback'].rich_text.map((part) => part.plain_text).join('') === 'Synthetic check: verified by publisher boundary.');
	verify(checked.Status.select.name === 'Draft' && before.feedback.Status.select.name === 'Draft');
	verify(JSON.stringify(checked.Title) === JSON.stringify(before.feedback.Title));
	console.log('PASS: feedback write, Draft preserved, cross-scope access denied');

	step = 'analytics: permitted update and readback';
	await writer.write({ kind: 'analytics', pageId: analytics.pageId, values: {
		dailyPageViews: 18, weeklyUniqueVisitors: null, viewsPerEntry: null, countries: { ID: 12, SG: 6 },
	} });
	const analyticsResult = await read(analytics.token, 'pages', analytics.pageId);
	verify(analyticsResult.ok);
	const props = (await analyticsResult.json()).properties;
	verify(props['Daily Page Views'].number === 18 && props['Estimated Weekly Unique Visitors'].number === null);
	verify(props['Views per Entry'].rich_text.length === 0);
	verify(props['Approximate Countries'].rich_text.map((part) => part.plain_text).join('') === '{"ID":12,"SG":6}');
	verify(JSON.stringify(props.Title) === JSON.stringify(before.analytics.Title));
	console.log('PASS: aggregate write, title preserved, cross-scope access denied');
} catch {
	console.error('FAIL: ' + step);
	process.exitCode = 1;
}
