// Binding-only staging entry point. This is not mounted in the public Worker.
import { createReleaseControl } from './release-control.mjs';
import { createReleaseReader } from './release-reader.mjs';

const hash = /^[a-f0-9]{64}$/;
const prefixPattern = /^diary\/private-reader\/[a-z0-9-]{1,64}\/$/;
const maxRecordBytes = 8192;

export function createR2ReleaseReader({ DIARY_RELEASES: bucket, DIARY_RELEASE_PREFIX: prefix, DIARY_BASELINE: baseline }) {
	if (!bucket || typeof bucket.get !== 'function' || typeof prefix !== 'string' ||
		!prefixPattern.test(prefix) || typeof baseline !== 'string' || !hash.test(baseline)) {
		throw new Error('Private reader configuration is invalid');
	}
	async function read(key, limit) {
		const object = await bucket.get(prefix + key);
		if (object === null) return null; // Provider-confirmed absence only.
		if (!Number.isSafeInteger(object?.size) || object.size < 0 || object.size > limit) {
			throw new Error('Invalid private object size');
		}
		const bytes = new Uint8Array(await object.arrayBuffer());
		if (bytes.byteLength !== object.size) throw new Error('Incomplete private object');
		return bytes;
	}
	const control = createReleaseControl({
		baseline,
		store: {
			async read(slot) {
				const bytes = await read('journal/' + slot + '.json', maxRecordBytes);
				return bytes === null ? null : JSON.parse(new TextDecoder('utf-8', { fatal:true }).decode(bytes));
			},
		},
	});
	return createReleaseReader({
		control,
		readObject(digest, limit) {
			if (!hash.test(digest)) throw new Error('Invalid object identity');
			return read('objects/' + digest, limit);
		},
	});
}

export default {
	async fetch(request, env) {
		try {
			return await createR2ReleaseReader(env)(request);
		} catch {
			return new Response(request.method === 'HEAD' ? null : 'Situs sedang tidak tersedia. Coba lagi nanti.', {
				status:503, headers:{ 'Content-Type':'text/plain; charset=utf-8', 'Cache-Control':'no-store', 'X-Content-Type-Options':'nosniff' },
			});
		}
	},
};
