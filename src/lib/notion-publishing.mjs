import { createHash } from 'node:crypto';

const NOTION_API = 'https://api.notion.com/v1';
const NOTION_VERSION = '2026-03-11';
const REQUEST_DEADLINE_MS = 10_000;
const MAX_PAGES_PER_COLLECTION = 1_000;

function richText(block) {
	const values = block[block.type]?.rich_text;
	if (!Array.isArray(values)) throw new Error(`Unsupported or incomplete Notion block: ${block.type}`);
	return values.map((item) => {
		if (typeof item?.plain_text !== 'string') throw new Error('Notion rich text is incomplete.');
		if (item.type && item.type !== 'text') throw new Error('Unsupported Notion rich text.');
		if (item.href || item.text?.link?.url) throw new Error('Notion hyperlinks are not supported by this text-only reader.');
		return item.plain_text;
	}).join('');
}

function blockText(block) {
	switch (block.type) {
		case 'paragraph': return richText(block);
		case 'heading_1':
	case 'heading_2':
	case 'heading_3': return richText(block);
		case 'bulleted_list_item': return `• ${richText(block)}`;
		case 'numbered_list_item': return richText(block);
		case 'quote': return richText(block);
		case 'to_do': {
			const text = richText(block);
			const checked = block.to_do?.checked;
			if (typeof checked !== 'boolean') throw new Error('Notion checklist state is incomplete.');
			return `${checked ? '☑' : '☐'} ${text}`;
		}
		default: throw new Error(`Unsupported Notion block: ${block.type}`);
	}
}

async function notionRequest(path, token, fetchImpl, options = {}, timeoutMs = REQUEST_DEADLINE_MS) {
	try {
		const response = await fetchImpl(`${NOTION_API}${path}`, {
			...options,
			redirect: 'error',
			signal: AbortSignal.timeout(timeoutMs),
			headers: { Authorization: `Bearer ${token}`, 'Notion-Version': NOTION_VERSION, ...(options.method === 'POST' ? { 'Content-Type': 'application/json' } : {}), ...options.headers },
		});
		if (!response.ok) throw new Error('Notion request rejected.');
		return await response.json();
	} catch {
		throw new Error('Notion read failed or exceeded its deadline. No response details were logged.');
	}
}

async function readAll(path, token, fetchImpl, requestOptions = {}, timeoutMs = REQUEST_DEADLINE_MS) {
	const results = [];
	let cursor;
	let scannedPages = 0;
	const seenCursors = new Set();
	do {
		if (++scannedPages > MAX_PAGES_PER_COLLECTION) throw new Error('Notion result exceeded the safe page limit.');
		const isPost = requestOptions.method === 'POST';
		const separator = path.includes('?') ? '&' : '?';
		const paginatedPath = isPost ? path : `${path}${separator}page_size=100${cursor ? `&start_cursor=${encodeURIComponent(cursor)}` : ''}`;
		const page = await notionRequest(paginatedPath, token, fetchImpl, isPost
			? { ...requestOptions, body: JSON.stringify({ ...(requestOptions.query ?? {}), page_size: 100, ...(cursor ? { start_cursor: cursor } : {}) }) }
			: requestOptions, timeoutMs);
		if (!Array.isArray(page.results) || typeof page.has_more !== 'boolean') throw new Error('Notion archive response is incomplete.');
		results.push(...page.results);
		if (page.has_more && (typeof page.next_cursor !== 'string' || !page.next_cursor)) throw new Error('Notion archive cursor is missing.');
		cursor = page.has_more ? page.next_cursor : undefined;
		if (cursor && seenCursors.has(cursor)) throw new Error('Notion pagination repeated a cursor.');
		if (cursor) seenCursors.add(cursor);
	} while (cursor);
	return results;
}

async function bodyFromBlocks(blocks, token, fetchImpl, timeoutMs, depth = 0) {
	if (depth > 20) throw new Error('Notion body exceeded the safe nesting limit.');
	const chunks = [];
	for (const block of blocks) {
		const ownText = blockText(block);
		if (ownText) chunks.push(ownText);
		if (block.has_children) {
			if (typeof block.id !== 'string') throw new Error('Notion child block identity is missing.');
			const children = await readAll(`/blocks/${encodeURIComponent(block.id)}/children`, token, fetchImpl, {}, timeoutMs);
			chunks.push(await bodyFromBlocks(children, token, fetchImpl, timeoutMs, depth + 1));
		}
	}
	return chunks.filter(Boolean).join('\n\n');
}

async function pageBody(pageId, token, fetchImpl, timeoutMs) {
	const blocks = await readAll(`/blocks/${encodeURIComponent(pageId)}/children`, token, fetchImpl, {}, timeoutMs);
	const content = await bodyFromBlocks(blocks, token, fetchImpl, timeoutMs);
	if (!content.trim()) throw new Error('A Ready submission has no readable body.');
	return content;
}

function statusOf(page) {
	const status = page.properties?.Status?.status?.name ?? page.properties?.Status?.select?.name;
	if (typeof status !== 'string') throw new Error('Notion submission status is missing.');
	return status;
}

function titleOf(page) {
	const property = Object.values(page.properties ?? {}).find((value) => value?.type === 'title');
	if (!property) return undefined;
	if (!Array.isArray(property.title)) throw new Error('Notion title is incomplete.');
	const title = property.title.map((part) => {
		if (typeof part?.plain_text !== 'string') throw new Error('Notion title is incomplete.');
		return part.plain_text;
	}).join('').trim();
	return title || undefined;
}

/** Read a private preview archive; publishedEntries must be trusted deployment output. */
export async function readNotionArchive({ dataSourceId, token, fetchImpl = fetch, publishedEntries = [], previewTime, requestTimeoutMs = REQUEST_DEADLINE_MS }) {
	if (!dataSourceId || !token) throw new Error('Notion data source and token are required.');
	if (!Array.isArray(publishedEntries)) throw new Error('Trusted published baseline must be an array.');
	if (typeof previewTime !== 'string' || Number.isNaN(Date.parse(previewTime))) throw new Error('A valid private preview time is required.');
	const publishedById = new Map(publishedEntries.map((entry) => [entry.id, entry]));
	if (publishedById.size !== publishedEntries.length) throw new Error('Trusted published baseline contains duplicate identities.');
	const pages = await readAll(`/data_sources/${encodeURIComponent(dataSourceId)}/query`, token, fetchImpl, { method: 'POST', body: JSON.stringify({ page_size: 100 }) }, requestTimeoutMs);
	const entriesById = new Map(publishedById);
	const seenReadyIds = new Set();
	for (const page of pages) {
		if (!page || page.archived || page.in_trash) continue;
		const status = statusOf(page);
		if (status !== 'Ready') continue;
		if (typeof page.id !== 'string' || !page.id) throw new Error('Notion submission identity is missing.');
		const id = page.id.replaceAll('-', '');
		if (seenReadyIds.has(id)) throw new Error('Notion archive contains duplicate submission identities.');
		seenReadyIds.add(id);
		if (publishedById.has(id)) continue;
		const entry = {
			id,
			...(titleOf(page) ? { title: titleOf(page) } : {}),
			content: await pageBody(page.id, token, fetchImpl, requestTimeoutMs),
			publishedAt: previewTime,
		};
		entriesById.set(id, entry);
	}
	const entries = [...entriesById.values()];
	return entries.sort((left, right) => Date.parse(right.publishedAt) - Date.parse(left.publishedAt));
}

const notionId = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;

export function notionReadyVersion({ pageId, title, content, revisionOf }) {
	return 'sha256:' + createHash('sha256').update(JSON.stringify([
		'gita-diary-ready-v1', pageId.toLowerCase(), title ?? null, content, revisionOf?.toLowerCase() ?? null,
	])).digest('hex');
}

/** Read only the exact production submissions source, without trusting a dispatch payload. */
export async function inspectNotionReady({ dataSourceId, token, fetchImpl = fetch, requestTimeoutMs = REQUEST_DEADLINE_MS }) {
	if (!notionId.test(dataSourceId) || !token) throw new Error('Ready audit requires a scoped Notion source.');
	const pages = await readAll(`/data_sources/${dataSourceId}/query`, token, fetchImpl, {
		method: 'POST',
		query: { filter: { or: ['Ready', 'Publishing'].map((equals) => ({ property: 'Status', select: { equals } })) } },
	}, requestTimeoutMs);
	const candidates = [];
	const seen = new Set();
	for (const page of pages) {
		if (!page || page.archived || page.in_trash) continue;
		const status = statusOf(page);
		if (!['Ready', 'Publishing'].includes(status)) continue;
		if (!notionId.test(page.id) || page.parent?.type !== 'data_source_id' ||
			page.parent.data_source_id?.toLowerCase() !== dataSourceId.toLowerCase() || seen.has(page.id.toLowerCase())) {
			throw new Error('Notion returned an invalid, duplicate or cross-source candidate.');
		}
		seen.add(page.id.toLowerCase());
		const badge = page.properties?.['Ready Version'];
		const revision = page.properties?.['Revision Of'];
		if (!Array.isArray(badge?.rich_text) || badge.rich_text.some((part) => typeof part?.plain_text !== 'string') ||
			!Array.isArray(revision?.relation) || revision.has_more || revision.relation.length > 1 ||
			revision.relation.some(({ id }) => !notionId.test(id))) {
			throw new Error('Notion publication metadata is incomplete.');
		}
		const version = badge.rich_text.map(({ plain_text }) => plain_text).join('');
		// A bare Ready status and stale publication authorizations never authorize a live write.
		if (!/^sha256:[a-f0-9]{64}$/.test(version)) {
			candidates.push({ pageId: page.id, state: 'unbound' });
			continue;
		}
		const content = await pageBody(page.id, token, fetchImpl, requestTimeoutMs);
		const digest = notionReadyVersion({ pageId: page.id, title: titleOf(page), content, revisionOf: revision.relation[0]?.id });
		candidates.push({ pageId: page.id, state: digest === version ? 'authorized' : 'changed' });
	}
	return candidates;
}
