import path from 'node:path';

const fixtureJson = process.env.GITA_DIARY_WITHDRAWAL_TEST_ENTRIES_JSON;
const output = process.env.GITA_DIARY_WITHDRAWAL_TEST_OUTPUT_DIR;
const cache = process.env.GITA_DIARY_WITHDRAWAL_TEST_CACHE_DIR;
if (typeof fixtureJson !== 'string' || !Array.isArray(JSON.parse(fixtureJson))) {
	throw new Error('Withdrawal build test requires explicit synthetic entries.');
}
if (!output || !/^\.local\/builds\/ticket-13-withdrawal-[A-Za-z0-9_-]+$/.test(output)) {
	throw new Error('Withdrawal build output must use its unique ignored directory.');
}
if (!cache || !/^\.local\/builds\/ticket-13-cache-[A-Za-z0-9_-]+$/.test(cache)) {
	throw new Error('Withdrawal build cache must use its unique ignored directory.');
}

export default {
	output: 'static',
	outDir: path.resolve(output),
	cacheDir: path.resolve(cache),
	site: 'https://gita-diary.invalid',
	vite: { define: {
		'process.env.GITA_DIARY_FIXTURE_JSON': JSON.stringify(fixtureJson),
		'process.env.GITA_DIARY_BUILD_MODE': JSON.stringify('public-approved'),
	} },
	// This configuration is an isolated synthetic build, never a provider deployment.
};
