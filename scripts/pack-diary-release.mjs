import { readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { buildPublicBundle } from '../publisher/release-reader.mjs';

// Input must be an isolated Astro public build created from the already validated snapshot.
export async function packDiaryRelease(output) {
	const files = new Map();
	async function walk(relative) {
		for (const dirent of await readdir(join(output,relative),{withFileTypes:true})) {
			const file = relative + dirent.name;
			if (dirent.isDirectory()) {
				await walk(file + '/');
			} else {
				if (!dirent.isFile()) throw Error('Unexpected public build file type');
				// Cloudflare configuration metadata is not a public URL.
				if (['.assetsignore','_headers','_redirects'].includes(file)) continue;
				const url = file === 'index.html' ? '/' : '/' + file.replace(/\/index\.html$/,'/');
				const bytes = await readFile(join(output,file));
				files.set(url,bytes);
			}
		}
	}
	await walk('');
	return buildPublicBundle(files);
}
