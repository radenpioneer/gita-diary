import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { readNotionArchive } from '../src/lib/notion-publishing.mjs';

const local = path.resolve('.local');
const target = path.join(local, 'entries.json');
const publishedBaselinePath = path.join(local, 'published-entries.json');
const temporary = path.join(local, `entries-${process.pid}-${randomUUID()}.tmp`);

try {
	let publishedEntries = [];
	try {
		publishedEntries = JSON.parse(await readFile(publishedBaselinePath, 'utf8'));
	} catch (error) {
		if (!(error instanceof Error && 'code' in error && error.code === 'ENOENT')) throw error;
	}
	const previewTime = process.env.GITA_DIARY_PREVIEW_TIME ?? new Date().toISOString();
	const entries = await readNotionArchive({
		dataSourceId: process.env.NOTION_DATA_SOURCE_ID,
		token: process.env.NOTION_API_KEY,
		publishedEntries,
		previewTime,
	});
	await mkdir(local, { recursive: true });
	await writeFile(temporary, `${JSON.stringify(entries, null, 2)}\n`, { mode: 0o600, flag: 'wx' });
	await rename(temporary, target);
	console.log(`Read complete private preview archive (${entries.length} entries).`);
} catch (error) {
	console.error(error instanceof Error ? error.message : 'Notion preview read failed.');
	process.exitCode = 1;
}
