import { readFileSync } from 'node:fs';
import path from 'node:path';
import baseConfig from './astro.config.mjs';

let fixtureJson = '[]';
try {
	fixtureJson = readFileSync(path.resolve('.local/entries.json'), 'utf8');
} catch (error) {
	if (!(error instanceof Error && 'code' in error && error.code === 'ENOENT')) throw error;
}

export default {
	...baseConfig,
	vite: {
		...baseConfig.vite,
		define: {
			...baseConfig.vite.define,
			'process.env.GITA_DIARY_FIXTURE_JSON': JSON.stringify(fixtureJson),
			'process.env.GITA_DIARY_BUILD_MODE': JSON.stringify('test-preview'),
		},
	},
};
