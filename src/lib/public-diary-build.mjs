import { createRequire } from 'node:module';
import { mkdir, writeFile } from 'node:fs/promises';
import { Resvg } from '@resvg/resvg-js';
import { parseEntrySnapshot } from './entry-snapshot.mjs';
import { getApprovedSiteIdentity } from './site-identity.mjs';
import { CARD_HEIGHT, CARD_WIDTH, cardPath, cleanText, publicationLabel, sharingTitle, shorten } from './search-and-sharing.mjs';

const require = createRequire(import.meta.url);
const fontFile = require.resolve('@expo-google-fonts/lora/400Regular/Lora_400Regular.ttf');
const font = { fontFiles: [fontFile], loadSystemFonts: false, defaultFontFamily: 'Lora' };
const xml = (value) => value.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');

function linesFor(title) {
	const lines = [];
	for (const word of shorten(cleanText(title), 142).split(' ')) {
		const last = lines.at(-1);
		if (last && Array.from(last + ' ' + word).length <= 28) lines[lines.length - 1] += ' ' + word;
		else {
			const chars = Array.from(word);
			for (let offset = 0; offset < chars.length; offset += 28) lines.push(chars.slice(offset, offset + 28).join(''));
		}
	}
	if (lines.length > 5) return [...lines.slice(0, 4), shorten(lines[4] + '…', 28)];
	return lines;
}

function fittedLine(line, y, size) {
	const text = `<text y="${y}" font-family="Lora" font-size="${size}">${xml(line)}</text>`;
	const sample = `<svg xmlns="http://www.w3.org/2000/svg" width="2000" height="630">${text}</svg>`;
	const box = new Resvg(sample, { font }).getBBox();
	const width = box ? box.x + box.width : 0;
	const scale = width > 990 ? 990 / width : 1;
	return `<g transform="translate(105 0) scale(${scale} 1)">${text}</g>`;
}

function png(identity, entry) {
	const title = entry ? sharingTitle(entry) : identity.title;
	const lines = linesFor(title);
	const fontSize = lines.length <= 2 ? 56 : 47;
	const lineHeight = fontSize * 1.18;
	const start = 308 - (lines.length - 1) * lineHeight / 2;
	const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${CARD_WIDTH}" height="${CARD_HEIGHT}" viewBox="0 0 1200 630">
		<rect width="1200" height="630" fill="#f7f3e9"/>
		<rect x="53" y="50" width="1094" height="530" fill="none" stroke="#dfd8ca" stroke-width="2"/>
		<path d="M105 128h65 M105 480h990" fill="none" stroke="${identity.accentColor}" stroke-width="3"/>
		<g font-family="Lora" fill="#25231f">
			${lines.map((line, index) => fittedLine(line, start + index * lineHeight, fontSize)).join('')}
			${entry ? `<text x="105" y="526" font-size="26">${xml(publicationLabel(entry.publishedAt))}</text>` : ''}
			<text x="1095" y="526" text-anchor="end" fill="${identity.accentColor}" font-size="25">${xml(shorten(cleanText(identity.title), 34))}</text>
		</g>
	</svg>`;
	return new Resvg(svg, { font }).render().asPng();
}

/** Opt-in, static only: no Notion/API access, no live deployment, no private-build artifacts. */
export function publicDiaryBuild({ fixtureJson, site, identityJson = '', outDir, cacheDir }) {
	const entries = parseEntrySnapshot(fixtureJson);
	const identity = getApprovedSiteIdentity({ GITA_DIARY_APPROVED_SITE_IDENTITY_JSON: identityJson });
	return {
		output: 'static',
		outDir,
		cacheDir,
		site,
		vite: { define: {
			'process.env.GITA_DIARY_FIXTURE_JSON': JSON.stringify(JSON.stringify(entries)),
			'process.env.GITA_DIARY_BUILD_MODE': JSON.stringify('public-approved'),
			'import.meta.env.GITA_DIARY_APPROVED_SITE_IDENTITY_JSON': JSON.stringify(identityJson),
		} },
		integrations: [{
			name: 'gita-diary-public-sharing',
			hooks: { 'astro:build:done': async ({ dir }) => {
				await mkdir(new URL('share/', dir), { recursive: true });
				for (const entry of [undefined, ...entries]) {
					await writeFile(new URL(cardPath(entry).slice(1), dir), png(identity, entry));
				}
			} },
		}],
	};
}
