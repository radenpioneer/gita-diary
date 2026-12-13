import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { publicDiaryBuild } from './src/lib/public-diary-build.mjs';
import { PRIMARY_ORIGIN } from './src/lib/search-and-sharing.mjs';

// Only the already-authorized, privacy-checked release snapshot may enter this config.
// A fresh, ignored directory keeps output isolated from placeholders and previews.
const snapshot = process.env.GITA_DIARY_APPROVED_SNAPSHOT;
const output = process.env.GITA_DIARY_BUILD_DIR;
if (!snapshot || !output || !/^\.local\/builds\/release-[A-Za-z0-9_-]+$/.test(output)) {
	throw new Error('Public builds require an explicit approved snapshot and .local/builds/release-<id>.');
}

if (existsSync(output)) throw new Error('Choose a fresh public build directory.');

export default publicDiaryBuild({
	fixtureJson: readFileSync(snapshot, 'utf8'),
	identityJson: process.env.GITA_DIARY_APPROVED_SITE_IDENTITY_JSON ?? '',
	site: PRIMARY_ORIGIN,
	outDir: path.resolve(output),
	cacheDir: path.resolve(output + '-cache'),
});
