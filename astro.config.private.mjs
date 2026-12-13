import { readFileSync } from 'node:fs';
import path from 'node:path';
const fixtureJson = readFileSync(path.resolve('.local/entries.json'), 'utf8');
const output = process.env.GITA_DIARY_BUILD_DIR;
if (!output || !/^\.local\/builds\/[A-Za-z0-9_-]+$/.test(output)) {
	throw new Error('Private builds must use a unique path under .local/builds/.');
}

export default {
	outDir: path.resolve(output),
	cacheDir: path.resolve(output, '.astro-cache'),
	vite: { define: {
		'process.env.GITA_DIARY_FIXTURE_JSON': JSON.stringify(fixtureJson),
		'process.env.GITA_DIARY_BUILD_MODE': JSON.stringify('private-preview'),
	} },
};
