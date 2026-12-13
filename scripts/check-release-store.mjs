import { AwsClient } from 'aws4fetch';

const env = process.env;
const account = env.CLOUDFLARE_ACCOUNT_ID;
const bucket = env.DIARY_R2_BUCKET;
let status;

try {
	if (env.GITHUB_ACTIONS !== 'true' || env.GITHUB_REPOSITORY !== 'radenpioneer/gita-diary' ||
		env.GITHUB_REF !== 'refs/heads/main' || env.GITHUB_EVENT_NAME !== 'workflow_dispatch' ||
		!/^[a-f0-9]{32}$/i.test(account ?? '') || !/^[a-z0-9][a-z0-9-]{1,61}[a-z0-9]$/.test(bucket ?? '') ||
		!env.DIARY_R2_ACCESS_KEY || !env.DIARY_R2_SECRET_KEY) {
		throw new Error('Incomplete configuration.');
	}
	const r2 = new AwsClient({ accessKeyId: env.DIARY_R2_ACCESS_KEY, secretAccessKey: env.DIARY_R2_SECRET_KEY, service: 's3', region: 'auto' });
	const url = `https://${account}.r2.cloudflarestorage.com/${bucket}?list-type=2&prefix=diary%2Freleases%2F&max-keys=1`;
	const response = await r2.fetch(url, { method: 'GET', redirect: 'error', signal: AbortSignal.timeout(15_000) });
	status = response.status;
	if (!response.ok) throw new Error('Release store did not accept read access.');
	console.log('R2 release store read-only check passed.');
} catch {
	const hint = Number.isInteger(status) ? ` (HTTP ${status})` : ' (configuration or connectivity)';
	console.error(`R2 release store read-only check stopped${hint}.`);
	process.exitCode = 1;
}
