import { readFileSync } from 'node:fs';
import path from 'node:path';
import baseConfig from './astro.config.mjs';

const fixtureJson = readFileSync(path.resolve('.local/published-entries.json'), 'utf8');

export default {
	...baseConfig,
	site: 'https://gita-diary.invalid',
	vite: {
		...baseConfig.vite,
		define: {
			...baseConfig.vite.define,
			'process.env.GITA_DIARY_FIXTURE_JSON': JSON.stringify(fixtureJson),
			'process.env.GITA_DIARY_BUILD_MODE': JSON.stringify('public-approved'),
		},
	},
};
