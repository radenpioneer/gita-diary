// @ts-check
import { defineConfig } from 'astro/config';
import cloudflare from '@astrojs/cloudflare';

// https://astro.build/config
export default defineConfig({
	adapter: cloudflare(),
	vite: {
		define: {
			'process.env.GITA_DIARY_FIXTURE_JSON': JSON.stringify('[]'),
			'process.env.GITA_DIARY_BUILD_MODE': JSON.stringify('placeholder'),
			'import.meta.env.GITA_DIARY_APPROVED_SITE_IDENTITY_JSON': JSON.stringify(process.env.GITA_DIARY_APPROVED_SITE_IDENTITY_JSON ?? ''),
		},
	},
});
