// Read-only fetch handler. The caller provides strong, private object reads and control state.
// Deliberately not mounted by the live Worker.
const hashPattern = /^[0-9a-f]{64}$/;
const maxManifestBytes = 1024 * 1024;
const maxBodyBytes = 4 * 1024 * 1024;
const maxRoutes = 8192;
const text = new TextEncoder();
const html = 'text/html; charset=utf-8';
const xml = 'application/xml; charset=utf-8';
const fixedTypes = new Map([
	['/',html], ['/about/',html], ['/archive/',html], ['/404.html',html],
	['/robots.txt','text/plain; charset=utf-8'],
	['/rss.xml',xml], ['/sitemap.xml',xml],
	['/favicon.ico','image/x-icon'], ['/favicon.svg','image/svg+xml'],
]);
const assetTypes = new Map([
	['css','text/css; charset=utf-8'], ['js','text/javascript; charset=utf-8'],
	['woff','font/woff'], ['woff2','font/woff2'],
]);

function contentType(path) {
	if (fixedTypes.has(path)) return fixedTypes.get(path);
	if (/^\/(?:entry\/[A-Za-z0-9_-]+|page\/[1-9][0-9]*|archive\/[0-9]{4}(?:\/[0-9]{2}(?:\/[0-9]{2})?)?)\/$/.test(path)) return html;
	if (/^\/share\/(?:site|entry-[A-Za-z0-9_-]+)\.png$/.test(path)) return 'image/png';
	const asset = /^\/_astro\/[A-Za-z0-9_.-]+\.(css|js|woff2?)$/.exec(path);
	return asset && assetTypes.get(asset[1]);
}

async function sha256(bytes) {
	const digest = await crypto.subtle.digest('SHA-256', bytes);
	return Array.from(new Uint8Array(digest), x => x.toString(16).padStart(2,'0')).join('');
}

function validHash(value) { return typeof value === 'string' && hashPattern.test(value); }
function validBytes(value, limit) { return value instanceof Uint8Array && value.byteLength <= limit; }

// Only pack an already privacy-validated static public build. This is not a content validator.
export async function buildPublicBundle(files) {
	const routes = [];
	const objects = new Map();
	for (const [path, body] of [...files].sort(([a],[b])=>a<b?-1:a>b?1:0)) {
		const bytes = typeof body === 'string' ? text.encode(body) : body;
		if (typeof path !== 'string' || !contentType(path) || !validBytes(bytes,maxBodyBytes) ||
			routes.length >= maxRoutes || routes.at(-1)?.[0] === path) throw Error('Unexpected public build file');
		const digest = await sha256(bytes);
		routes.push([path,digest]);
		objects.set(digest,Uint8Array.from(bytes));
	}
	if (!routes.some(([path]) => path==='/')) throw Error('Missing public index');
	const manifest = text.encode(JSON.stringify({schema:1,routes}));
	if (!validBytes(manifest,maxManifestBytes)) throw Error('Public manifest exceeds its size limit');
	const digest = await sha256(manifest);
	objects.set(digest,manifest);
	return {digest,objects};
}

function decodeManifest(bytes) {
	const value = JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(bytes));
	if (!value || value.schema !== 1 || Object.keys(value).length !== 2 ||
		!Array.isArray(value.routes) || value.routes.length > maxRoutes) throw Error('Invalid manifest');
	const routes = new Map();
	for (const row of value.routes) {
		if (!Array.isArray(row) || row.length !== 2 || typeof row[0] !== 'string' ||
			!contentType(row[0]) || !validHash(row[1]) || routes.has(row[0])) throw Error('Invalid manifest route');
		routes.set(row[0],row[1]);
	}
	if (!routes.has('/')) throw Error('Invalid manifest index');
	return routes;
}

async function verifiedObject(readObject,digest,limit) {
	if (!validHash(digest)) throw Error('Missing verified object identity');
	const stored = await readObject(digest,limit);
	if (!validBytes(stored,limit)) throw Error('Unavailable verified object');
	const bytes = Uint8Array.from(stored);
	if (await sha256(bytes) !== digest) throw Error('Invalid verified object');
	return bytes;
}

// Yield only bytes referenced by a verified manifest; never copy unrelated objects.
export async function* verifiedBundleObjects(readObject,digest) {
	const manifest = await verifiedObject(readObject,digest,maxManifestBytes);
	const routes = decodeManifest(manifest);
	for (const key of new Set(routes.values())) {
		yield [key,await verifiedObject(readObject,key,maxBodyBytes)];
	}
	yield [digest,manifest];
}

export function createReleaseReader({control,readObject}) {
	return async request => {
		const head = request.method === 'HEAD';
		const respond = (body,status,type,headers={}) => new Response(head ? null : body,{
			status,headers:{
				'Content-Type':type,'Cache-Control':'no-store','X-Content-Type-Options':'nosniff',...headers,
			},
		});
		const plain = 'text/plain; charset=utf-8';
		if (!head && request.method !== 'GET') return respond('Metode tidak didukung.',405,plain,{Allow:'GET, HEAD'});
		const path = new URL(request.url).pathname;
		const type = contentType(path);
		if (!type) return respond('Halaman tidak ditemukan.',404,plain);
		try {
			const state = await control.status();
			const routes = decodeManifest(await verifiedObject(readObject,state.active.bundle,maxManifestBytes));
			const key = routes.get(path);
			if (!key) return respond('Halaman tidak ditemukan.',404,plain);
			return respond(await verifiedObject(readObject,key,maxBodyBytes),path==='/404.html'?404:200,type);
		} catch {
			return respond('Situs sedang tidak tersedia. Coba lagi nanti.',503,plain);
		}
	};
}
