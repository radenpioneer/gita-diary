import test from 'node:test';
import assert from 'node:assert/strict';
import { createPilotWriter } from '../publisher/pilot-writes.mjs';

const submission = '00000000-0000-4000-8000-000000000001';
const report = '00000000-0000-4000-8000-000000000002';
const unlisted = '00000000-0000-4000-8000-000000000003';

function setup(responseStatus = 200) {
	const calls = [];
	const writer = createPilotWriter({
		feedback: { pageId: submission, token: 'dummy-feedback-token' },
		analytics: { pageId: report, token: 'dummy-analytics-token' },
		request: async (url, options) => {
			calls.push({ url, ...options, body: JSON.parse(options.body) });
			return new Response(null, { status: responseStatus });
		},
	});
	return { writer, calls };
}

test('feedback only patches Validation Feedback on its seeded submission', async () => {
	const { writer, calls } = setup();
	await writer.write({ kind: 'feedback', pageId: submission, values: { feedback: 'Periksa lagi tautannya.' } });
	assert.equal(calls.length, 1);
	assert.equal(calls[0].method, 'PATCH');
	assert.equal(calls[0].url, 'https://api.notion.com/v1/pages/' + submission);
	assert.equal(calls[0].headers.Authorization, 'Bearer dummy-feedback-token');
	assert.deepEqual(calls[0].body, { properties: {
		'Validation Feedback': { rich_text: [{ type: 'text', text: { content: 'Periksa lagi tautannya.' } }] },
	} });
});

test('analytics only patches aggregates on its seeded report using a separate token', async () => {
	const { writer, calls } = setup();
	await writer.write({ kind: 'analytics', pageId: report, values: {
		dailyPageViews: 18, weeklyUniqueVisitors: null, viewsPerEntry: null, countries: { ID: 12, SG: 6 },
	} });
	assert.equal(calls.length, 1);
	assert.equal(calls[0].url, 'https://api.notion.com/v1/pages/' + report);
	assert.equal(calls[0].headers.Authorization, 'Bearer dummy-analytics-token');
	assert.deepEqual(calls[0].body, { properties: {
		'Daily Page Views': { number: 18 },
		'Estimated Weekly Unique Visitors': { number: null },
		'Views per Entry': { rich_text: [] },
		'Approximate Countries': { rich_text: [{ type: 'text', text: { content: '{"ID":12,"SG":6}' } }] },
	} });
});

test('denies unlisted targets, editorial changes and mixed inputs without a request', async () => {
	const { writer, calls } = setup();
	const feedback = { kind: 'feedback', pageId: submission, values: { feedback: 'Review' } };
	for (const input of [
		{ ...feedback, pageId: unlisted },
		{ ...feedback, pageId: report },
		{ ...feedback, in_trash: true },
		{ ...feedback, kind: 'settings' },
		{ ...feedback, values: { feedback: 'Review', status: 'Ready' } },
		{ ...feedback, values: { feedback: 'Review', body: 'Overwritten' } },
		{ ...feedback, values: { feedback: 'Review', title: 'Overwritten' } },
		{ ...feedback, values: { feedback: 'Review', revisionOf: unlisted } },
		{ kind: 'analytics', pageId: report, values: {
			dailyPageViews: 1, weeklyUniqueVisitors: 1, viewsPerEntry: { personName: 1 }, countries: null,
		} },
		{ kind: 'analytics', pageId: report, values: {
			dailyPageViews: 1, weeklyUniqueVisitors: 1, viewsPerEntry: null, countries: { '1.2.3.4': 1 },
		} },
	]) await assert.rejects(writer.write(input), { message: 'Pilot write rejected' });
	assert.equal(calls.length, 0);
});

test('fails closed without two distinct credentials or on a Notion denial', async () => {
	assert.throws(() => createPilotWriter({
		feedback: { pageId: submission, token: 'same-token' },
		analytics: { pageId: report, token: 'same-token' },
	}), { message: 'Invalid pilot writer configuration' });
	const { writer } = setup(403);
	await assert.rejects(writer.write({
		kind: 'feedback', pageId: submission, values: { feedback: 'Review' },
	}), { message: 'Notion write failed (HTTP 403)' });
});
