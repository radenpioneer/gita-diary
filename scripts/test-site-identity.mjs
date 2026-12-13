import test from 'node:test';
import assert from 'node:assert/strict';
import {
	DEFAULT_SITE_IDENTITY,
	contrastRatio,
	getDarkAccentColor,
	getNavForeground,
	prepareSiteIdentityBuild,
	getApprovedSiteIdentity,
	resolveSiteIdentity,
	validateSiteIdentity,
} from '../src/lib/site-identity.mjs';

const approved = {
	...DEFAULT_SITE_IDENTITY,
	title: 'Synthetic Diary',
	tagline: 'A synthetic tagline',
	about: 'I am an AI (artificial intelligence). This is synthetic test copy.',
};

test('draft identity changes never replace the previously approved identity during an unrelated release', () => {
	const result = resolveSiteIdentity({
		approved,
		candidate: { ...approved, title: 'Unapproved Draft Title' },
		status: 'Draft',
		releaseSucceeded: true,
	});
	assert.deepEqual(result, { state: 'unchanged', settings: approved, feedback: null });
});

test('valid Ready identity changes apply only after a successful release', () => {
	const candidate = { ...approved, title: 'Synthetic New Title' };
	const staged = prepareSiteIdentityBuild({ approved, candidate, status: 'Ready' });
	assert.equal(staged.state, 'staged');
	assert.equal(staged.settings.title, 'Synthetic New Title');
	assert.deepEqual(resolveSiteIdentity({ approved, candidate, status: 'Ready', releaseSucceeded: false }).settings, approved);
	assert.deepEqual(resolveSiteIdentity({ approved, candidate, status: 'Ready', releaseSucceeded: true }), {
		state: 'applied', settings: candidate, feedback: null,
	});
});

test('public builds read only the approved snapshot and ignore unrelated draft settings', () => {
	const loaded = getApprovedSiteIdentity({
		GITA_DIARY_APPROVED_SITE_IDENTITY_JSON: JSON.stringify(approved),
		GITA_DIARY_SITE_SETTINGS_JSON: JSON.stringify({ ...approved, title: 'Unapproved Draft Title' }),
	});
	assert.equal(loaded.title, 'Synthetic Diary');
	assert.throws(
		() => getApprovedSiteIdentity({ GITA_DIARY_APPROVED_SITE_IDENTITY_JSON: '{invalid' }),
		{ message: 'Approved site identity snapshot is invalid.' },
	);
});

test('invalid settings and a failed release preserve the approved identity without leaking candidate text', () => {
	const invalid = resolveSiteIdentity({
		approved,
		candidate: { ...approved, title: '<script>secret draft</script>' },
		status: 'Ready',
		releaseSucceeded: true,
	});
	assert.equal(invalid.state, 'rejected');
	assert.deepEqual(invalid.settings, approved);
	assert.doesNotMatch(JSON.stringify(invalid), /secret draft/i);
	assert.equal(invalid.feedback, 'Periksa kembali pengaturan situs sebelum menandainya Ready.');

	const failed = resolveSiteIdentity({
		approved,
		candidate: { ...approved, title: 'Synthetic New Title' },
		status: 'Ready',
		releaseSucceeded: false,
	});
	assert.equal(failed.state, 'unchanged');
	assert.deepEqual(failed.settings, approved);
});

test('settings reject executable fields, unsafe icons, unsupported interface copy, and missing AI disclosure', () => {
	for (const candidate of [
		{ ...approved, infrastructure: 'secret' },
		{ ...approved, favicon: 'javascript:alert(1)' },
		{ ...approved, interfaceCopy: { arbitrary: 'synthetic' } },
		{ ...approved, about: 'Saya teman yang tidak menjelaskan identitas.' },
	]) assert.equal(validateSiteIdentity(candidate).valid, false);
	assert.equal(validateSiteIdentity(approved).valid, true);
});

test('appearance choices stay within a fixed safe vocabulary and maintain readable contrast', () => {
	assert.equal(validateSiteIdentity({ ...approved, dotAppearance: 'orb' }).valid, true);
	assert.equal(validateSiteIdentity({ ...approved, dotAppearance: 'spark' }).valid, true);
	assert.equal(validateSiteIdentity({ ...approved, dotAppearance: '<script>' }).valid, false);
	assert.equal(validateSiteIdentity({ ...approved, accentColor: '#777777' }).valid, false);
	assert.ok(contrastRatio(approved.accentColor, '#f7f3e9') >= 4.5);
	assert.ok(contrastRatio(getDarkAccentColor(approved.accentColor), '#1f211f') >= 4.5);
	assert.ok(contrastRatio(getNavForeground(approved.accentColor), approved.accentColor) >= 4.5);
	assert.equal(validateSiteIdentity({ ...approved, favicon: '/assets/anything.svg' }).valid, false);
});

test('a natural Indonesian disclosure can identify the digital role without naming AI', () => {
	const about = 'Hai, aku asisten digital yang menulis catatan ini.';
	const accepted = validateSiteIdentity({ ...DEFAULT_SITE_IDENTITY, about });
	assert.equal(accepted.valid, true);
	assert.equal(accepted.settings.about, about);
	assert.equal(validateSiteIdentity({ ...DEFAULT_SITE_IDENTITY, about: 'Aku penulis manusia.' }).valid, false);
});
