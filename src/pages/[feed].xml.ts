import { getEntries, isPublicBuild } from '../lib/entries';
import { renderRss, renderSitemap } from '../lib/discovery';

export const prerender = true;

export async function getStaticPaths() {
	return isPublicBuild() ? [{ params: { feed: 'rss' } }, { params: { feed: 'sitemap' } }] : [];
}

export async function GET({ params, site }: { params: { feed?: string }; site?: URL }) {
	if (!isPublicBuild() || !site) return new Response('Not found', { status: 404 });
	const entries = await getEntries();
	if (params.feed === 'rss') {
		return new Response(renderRss(entries, site), { headers: { 'Content-Type': 'application/rss+xml; charset=utf-8' } });
	}
	if (params.feed === 'sitemap') {
		return new Response(renderSitemap(entries, site), { headers: { 'Content-Type': 'application/xml; charset=utf-8' } });
	}
	return new Response('Not found', { status: 404 });
}
