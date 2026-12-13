import { randomUUID } from 'node:crypto';
import { access, mkdir, rename, writeFile } from 'node:fs/promises';
import { spawn } from 'node:child_process';
import path from 'node:path';

const archive = path.resolve('.local/entries.json');
try {
	await access(archive);
} catch {
	console.error('No local archive. Run the private Notion fetch first.');
	process.exit(1);
}

const run = `${Date.now()}-${randomUUID()}`;
const output = `.local/builds/${run}`;
await mkdir(path.dirname(path.resolve(output)), { recursive: true });
const { NOTION_API_KEY: _key, NOTION_DATA_SOURCE_ID: _source, ...buildEnv } = process.env;
const result = await new Promise((resolve, reject) => {
	const child = spawn('npx', ['astro', 'build', '--config', 'astro.config.private.mjs'], {
		env: { ...buildEnv, GITA_DIARY_BUILD_DIR: output },
		stdio: 'inherit',
	});
	child.on('error', reject);
	child.on('exit', (code) => resolve(code ?? 1));
});
if (result !== 0) process.exit(result);

const privateOutput = path.resolve(output);
await access(path.join(privateOutput, 'index.html'));

const pointer = path.resolve('.local/current-build.txt');
const nextPointer = `${pointer}.${process.pid}.tmp`;
await writeFile(nextPointer, `${output}\n`, { mode: 0o600 });
await rename(nextPointer, pointer);
console.log(`Private static build ready at ${output}. No deployment was started.`);
