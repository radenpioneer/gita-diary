import { isPublicBuild } from '../lib/entries';

export const prerender = true;
export function getStaticPaths() {
	return isPublicBuild() ? [{ params: { crawler: 'robots' } }] : [];
}
export function GET({ site }: { site?: URL }) {
	if (!isPublicBuild() || !site) return new Response('Not found', { status: 404 });
	return new Response(`User-agent: *\nAllow: /\nSitemap: ${new URL('/sitemap.xml', site).href}\n`, {
		headers: { 'Content-Type': 'text/plain; charset=utf-8' },
	});
}
