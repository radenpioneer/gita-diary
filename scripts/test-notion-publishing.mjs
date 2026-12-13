import assert from 'node:assert/strict';
import test from 'node:test';
import { readNotionArchive } from '../src/lib/notion-publishing.mjs';

const PREVIEW_TIME = '2026-12-13T08:00:00Z';
const ready = (id, status, title, created_time = '2026-12-12T10:00:00Z') => ({
	id, created_time, archived: false, in_trash: false,
	properties: {
		Status: { status: { name: status } },
		Title: { type: 'title', title: title ? [{ plain_text: title }] : [] },
		Secret: { type: 'rich_text', rich_text: [{ plain_text: 'PRIVATE-PROPERTY-MUST-NOT-LEAK' }] },
	},
});

function transport({ pages, blocks = {}, repeatCursor = false, fail = false } = {}) {
	const calls = [];
	const fetchImpl = async (url, options = {}) => {
		calls.push({ url: String(url), options });
		const parsed = new URL(url);
		if (fail) throw new Error(`private response: ${parsed.pathname} ${parsed.search}`);
		if (parsed.pathname.endsWith('/query')) {
			const req = JSON.parse(options.body ?? '{}');
			if (!req.start_cursor) return Response.json({ results: pages.slice(0, 2), has_more: true, next_cursor: 'page-2' });
			return Response.json({ results: repeatCursor ? [] : pages.slice(2), has_more: repeatCursor, next_cursor: repeatCursor ? 'page-2' : null });
		}
		if (parsed.pathname.endsWith('/children')) {
			const id = decodeURIComponent(parsed.pathname.split('/').at(-2));
			return Response.json({ results: blocks[id] ?? [], has_more: false, next_cursor: null });
		}
		return new Response('not found', { status: 404 });
	};
	return { fetchImpl, calls };
}

test('uses the data-source API and Notion 2026 version; selects Ready and keeps trusted publication immutable', async () => {
	const pages = [
		ready('11111111-1111-1111-1111-111111111111', 'Ready', 'A title'),
		ready('22222222-2222-2222-2222-222222222222', 'Draft', 'Draft title'),
		ready('33333333-3333-3333-3333-333333333333', 'Ready', 'Changed title'),
	];
	const immutablePublished = { id: pages[2].id.replaceAll('-', ''), title: 'Original title', content: 'Trusted old version.', publishedAt: '2026-12-10T10:00:00Z' };
	const { fetchImpl, calls } = transport({ pages, blocks: {
		[pages[0].id]: [
			{ id: 'heading', type: 'heading_2', heading_2: { rich_text: [{ plain_text: 'First' }] } },
			{ id: 'para', type: 'paragraph', paragraph: { rich_text: [{ plain_text: 'Complete ' }, { plain_text: 'body.' }] } },
			{ id: 'list', type: 'bulleted_list_item', bulleted_list_item: { rich_text: [{ plain_text: 'A point' }] } },
		],
	} });
	const entries = await readNotionArchive({
		dataSourceId: 'synthetic-source-id', token: 'synthetic-token', fetchImpl,
		publishedEntries: [immutablePublished], previewTime: PREVIEW_TIME,
	});
	assert.equal(entries.length, 2);
	assert.deepEqual(entries[0], {
		id: pages[0].id.replaceAll('-', ''), title: 'A title',
		content: 'First\n\nComplete body.\n\n• A point', publishedAt: PREVIEW_TIME,
	});
	assert.deepEqual(entries[1], immutablePublished);
	assert.ok(!calls.some((call) => call.url.includes(pages[2].id)), 'a published page body is not reread');
	assert.ok(calls.every((call) => call.options.headers['Notion-Version'] === '2026-03-11' && call.options.redirect === 'error'));
	assert.ok(calls.every((call) => !JSON.stringify(call).includes('PRIVATE-PROPERTY')));
	const query = calls.find((call) => call.url.includes('/data_sources/'));
	assert.ok(query);
	assert.equal(query.options.method, 'POST');
	assert.ok(calls.some((call) => JSON.parse(call.options.body ?? '{}').start_cursor === 'page-2'));
});

test('demoting a Ready page removes it from the next preview instead of retaining stale preview content', async () => {
	const page = ready('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', 'Ready', 'Temporary');
	const initialTransport = transport({ pages: [page], blocks: {
		[page.id]: [{ id: 'p', type: 'paragraph', paragraph: { rich_text: [{ plain_text: 'Temporary preview.' }] } }],
	} });
	const first = await readNotionArchive({ dataSourceId: 'ds', token: 'token', fetchImpl: initialTransport.fetchImpl, previewTime: PREVIEW_TIME });
	assert.equal(first.length, 1);

	const demoted = { ...page, properties: { ...page.properties, Status: { status: { name: 'Draft' } } } };
	const second = await readNotionArchive({ dataSourceId: 'ds', token: 'token', fetchImpl: transport({ pages: [demoted] }).fetchImpl, previewTime: PREVIEW_TIME });
	assert.deepEqual(second, []);
});

test('does not silently drop unsupported blocks or incomplete rich text', async () => {
	const page = ready('bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb', 'Ready', 'Synthetic');
	for (const block of [
		{ id: 'x', type: 'image', image: {} },
		{ id: 'x', type: 'child_page', has_children: true, child_page: { title: 'Synthetic private child' } },
		{ id: 'x', type: 'paragraph', paragraph: { rich_text: [{ type: 'mention', plain_text: 'Synthetic mention' }] } },
		{ id: 'x', type: 'paragraph', paragraph: { rich_text: [{ text: { content: 'missing plain text' } }] } },
		{ id: 'x', type: 'paragraph', paragraph: { rich_text: [{ plain_text: 'linked text', href: 'https://example.invalid' }] } },
	]) {
		const { fetchImpl } = transport({ pages: [page], blocks: { [page.id]: [block] } });
		await assert.rejects(readNotionArchive({ dataSourceId: 'ds', token: 'token', fetchImpl, previewTime: PREVIEW_TIME }), /Unsupported|incomplete|hyperlinks/);
	}
});

test('aborts on incomplete pages and repeated cursors', async () => {
	const page = ready('cccccccc-cccc-cccc-cccc-cccccccccccc', 'Ready', 'Synthetic');
	const incomplete = async () => Response.json({ results: [], has_more: true, next_cursor: null });
	await assert.rejects(readNotionArchive({ dataSourceId: 'ds', token: 'token', fetchImpl: incomplete, previewTime: PREVIEW_TIME }), /cursor is missing/);
	const repeated = transport({ pages: [page], repeatCursor: true });
	await assert.rejects(readNotionArchive({ dataSourceId: 'ds', token: 'token', fetchImpl: repeated.fetchImpl, previewTime: PREVIEW_TIME }), /repeated a cursor/);
});

test('uses a request deadline and redacts transport errors', async () => {
	let signal;
	const slow = async (_url, options) => {
		signal = options.signal;
		return new Promise((_, reject) => signal.addEventListener('abort', () => reject(new Error('private id and response body'))));
	};
	await assert.rejects(readNotionArchive({ dataSourceId: 'private-source-id', token: 'token', fetchImpl: slow, previewTime: PREVIEW_TIME, requestTimeoutMs: 5 }), /No response details/);
	assert.equal(signal.aborted, true);
	const { fetchImpl } = transport({ pages: [], fail: true });
	await assert.rejects(readNotionArchive({ dataSourceId: 'private-source-id', token: 'token', fetchImpl, previewTime: PREVIEW_TIME }), (error) => {
		assert.doesNotMatch(error.message, /private-source-id|data_sources/);
		assert.match(error.message, /No response details/);
		return true;
	});
});

test('rejects missing settings and preview clock before making a request', async () => {
	let called = false;
	const fetchImpl = async () => { called = true; };
	await assert.rejects(readNotionArchive({ dataSourceId: '', token: 'token', fetchImpl, previewTime: PREVIEW_TIME }), /required/);
	await assert.rejects(readNotionArchive({ dataSourceId: 'ds', token: 'token', fetchImpl }), /preview time is required/);
	assert.equal(called, false);
});

test('duplicate Ready IDs abort the archive instead of silently replacing content', async () => {
	const page = ready('dddddddd-dddd-dddd-dddd-dddddddddddd', 'Ready', 'Synthetic');
	const { fetchImpl } = transport({ pages: [page, page], blocks: {
		[page.id]: [{ type: 'paragraph', paragraph: { rich_text: [{ plain_text: 'Synthetic body' }] } }],
	} });
	await assert.rejects(readNotionArchive({ dataSourceId: 'ds', token: 'token', fetchImpl, previewTime: PREVIEW_TIME }), /duplicate submission identities/);
});
