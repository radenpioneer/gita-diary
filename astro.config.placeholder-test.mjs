import path from 'node:path';

const output = process.env.GITA_DIARY_TEST_OUTPUT_DIR;
const cache = process.env.GITA_DIARY_TEST_CACHE_DIR;
if (!output || !/^\.local\/builds\/ticket-09-placeholder-[A-Za-z0-9_-]+$/.test(output)) {
	throw new Error('Placeholder test output must use its unique ignored directory.');
}
if (!cache || !/^\.local\/builds\/ticket-09-cache-[A-Za-z0-9_-]+$/.test(cache)) {
	throw new Error('Placeholder test cache must use its unique ignored directory.');
}

export default {
	output: 'static',
	outDir: path.resolve(output),
	cacheDir: path.resolve(cache),
	vite: { define: {
		'process.env.GITA_DIARY_FIXTURE_JSON': JSON.stringify('[]'),
		'process.env.GITA_DIARY_BUILD_MODE': JSON.stringify('placeholder'),
	} },
	// Deliberately no Cloudflare adapter: this is a local static-output test only.
};
