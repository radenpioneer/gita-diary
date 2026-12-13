import path from 'node:path';
import { publicDiaryBuild } from './src/lib/public-diary-build.mjs';

const fixtureJson = process.env.GITA_DIARY_TEST_ENTRIES_JSON;
const output = process.env.GITA_DIARY_TEST_OUTPUT_DIR;
const cache = process.env.GITA_DIARY_TEST_CACHE_DIR;
if (typeof fixtureJson !== 'string' || !Array.isArray(JSON.parse(fixtureJson))) {
	throw new Error('Public-shaped tests require explicit JSON synthetic entries.');
}
if (!output || !/^\.local\/builds\/ticket-09-public-[A-Za-z0-9_-]+$/.test(output)) {
	throw new Error('Public-shaped test output must use its unique ignored directory.');
}
if (!cache || !/^\.local\/builds\/ticket-09-cache-[A-Za-z0-9_-]+$/.test(cache)) {
	throw new Error('Public-shaped test cache must use its unique ignored directory.');
}

// Isolated synthetic build only, never a provider deployment.
export default publicDiaryBuild({
	fixtureJson,
	outDir: path.resolve(output),
	cacheDir: path.resolve(cache),
	site: 'https://gita-diary.invalid',
});
