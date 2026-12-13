import { inspectNotionReady } from '../src/lib/notion-publishing.mjs';

try {
	const env = process.env;
	if (env.GITHUB_ACTIONS !== 'true' || env.GITHUB_REPOSITORY !== 'radenpioneer/gita-diary' ||
		env.GITHUB_REF !== 'refs/heads/main' || !['repository_dispatch', 'schedule'].includes(env.GITHUB_EVENT_NAME)) {
		throw new Error('Invalid execution context.');
	}
	await inspectNotionReady({ dataSourceId: env.DIARY_NOTION_SUBMISSIONS_SOURCE, token: env.DIARY_NOTION_READ_TOKEN });
	console.log('Private Notion readiness check finished. No source data or credentials logged.');
} catch {
	console.error('Private Notion readiness check stopped. Verify the scoped access and source from the private console.');
	process.exitCode = 1;
}
