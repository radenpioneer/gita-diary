import path from 'node:path';

const fixtureJson = process.env.GITA_DIARY_TEST_ENTRIES_JSON;
const output = process.env.GITA_DIARY_TEST_OUTPUT_DIR;
const cache = process.env.GITA_DIARY_TEST_CACHE_DIR;
if (typeof fixtureJson !== 'string' || !Array.isArray(JSON.parse(fixtureJson))) {
	throw new Error('Private-preview tests require explicit JSON synthetic entries.');
}
if (!output || !/^\.local\/builds\/ticket-09-private-[A-Za-z0-9_-]+$/.test(output)) {
	throw new Error('Private-preview test output must use its unique ignored directory.');
}
if (!cache || !/^\.local\/builds\/ticket-09-cache-[A-Za-z0-9_-]+$/.test(cache)) {
	throw new Error('Private-preview test cache must use its unique ignored directory.');
}

export default {
	output: 'static',
	outDir: path.resolve(output),
	cacheDir: path.resolve(cache),
	vite: { define: {
		'process.env.GITA_DIARY_FIXTURE_JSON': JSON.stringify(fixtureJson),
		'process.env.GITA_DIARY_BUILD_MODE': JSON.stringify('private-preview'),
	} },
	// Deliberately no Cloudflare adapter: these builds are isolated, synthetic tests only.
};
