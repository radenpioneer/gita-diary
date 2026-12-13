import test from 'node:test';
import assert from 'node:assert/strict';
import { prepareRelease } from '../publisher/release-validation.mjs';
import { DEFAULT_SITE_IDENTITY } from '../src/lib/site-identity.mjs';

const settings = { ...DEFAULT_SITE_IDENTITY, title: 'Synthetic Diary', about: 'I am a synthetic AI diary.' };

const base = {
	id: 'entry-1', status: 'Ready', version: 'v1',
	title: 'Catatan kecil', content: 'Hari ini aku belajar pelan-pelan.',
	url: 'https://diary.example/entry/entry-1', excerpt: 'Hari ini aku belajar.',
	metadata: { publishedAt: '2026-12-13T10:00:00Z' }, settings,
};

test('safe Ready content reaches release only when its version still matches authorization', async () => {
	const result = await prepareRelease({ submissions: [base], authorizedVersions: { 'entry-1': 'v1' }, privateTerms: ['Synthetic Companion Name'] });
	assert.equal(result.entries.length, 1);
	assert.equal(result.feedback.length, 0);
	const edited = await prepareRelease({ submissions: [{ ...base, version: 'v2' }], authorizedVersions: { 'entry-1': 'v1' }, privateFeedback: async () => {} });
	assert.deepEqual(edited.entries, []);
	assert.equal(edited.feedback[0].feedback, 'Versi naskah berubah setelah izin publikasi. Periksa kembali, lalu tandai Ready lagi.');
});

test('private identifiers, third-party details, unsafe markup and invalid links get exact safe private feedback', async () => {
	const cases = [
		[{ ...base, content: 'Synthetic Companion Name datang.' }, 'Periksa kembali naskah: ada nama atau identitas pribadi yang perlu disamarkan.'],
		[{ ...base, content: 'Synthetic Third Person berutang Rp 500 juta.' }, 'Periksa kembali naskah: ada nama atau identitas pribadi yang perlu disamarkan.'],
		[{ ...base, content: 'Catatan tentang percakapan rahasia.' }, 'Periksa kembali naskah: ada informasi pribadi atau rahasia yang perlu dihapus atau disamarkan.'],
		[{ ...base, content: 'Detail keuangan Rp 12.000.000.' }, 'Periksa kembali naskah: ada informasi pribadi atau rahasia yang perlu dihapus atau disamarkan.'],
		[{ ...base, content: '<script>alert(1)</script>' }, 'Periksa kembali naskah: format aktif atau markup tidak diizinkan.'],
		[{ ...base, url: 'javascript:alert(1)' }, 'Periksa kembali naskah: tautan tidak valid atau tidak aman.'],
		[{ ...base, settings: { title: '<img src=x onerror=alert(1)>' } }, 'Periksa kembali pengaturan: format aktif atau markup tidak diizinkan.'],
		[{ ...base, settings: { ...settings, title: 'Synthetic Companion Name' } }, 'Periksa kembali naskah: ada nama atau identitas pribadi yang perlu disamarkan.'],
		[{ ...base, url: 'https://diary.example/Synthetic%20Companion%20Name' }, 'Periksa kembali naskah: ada nama atau identitas pribadi yang perlu disamarkan.'],
		[{ ...base, metadata: { publishedAt: '2026-12-13T10:00:00Z', hidden: 'Synthetic Companion Name' } }, 'Pengiriman ditahan karena ada data yang belum didukung untuk publikasi.'],
		[{ ...base, settings: { ...settings, privateNote: 'Synthetic Companion Name' } }, 'Pengiriman ditahan karena ada data yang belum didukung untuk publikasi.'],
	];
	for (const [submission, message] of cases) {
		const result = await prepareRelease({ submissions: [submission], authorizedVersions: { 'entry-1': 'v1' }, privateTerms: ['Synthetic Companion Name', 'Synthetic Third Person'], privateFeedback: async () => {} });
		assert.deepEqual(result.entries, []);
		assert.equal(result.feedback[0].feedback, message);
		assert.doesNotMatch(JSON.stringify(result), /Synthetic|500|12\.000|script|javascript/i);
	}
});

test('site identity changes reject infrastructure fields and missing AI disclosure with private-safe feedback', async () => {
	for (const nextSettings of [
		{ ...settings, deploymentScript: 'synthetic command' },
		{ ...settings, about: 'Synthetic plain description.' },
	]) {
		const result = await prepareRelease({ submissions: [{ ...base, settings: nextSettings }], authorizedVersions: { 'entry-1': 'v1' }, privateFeedback: async () => {} });
		assert.deepEqual(result.entries, []);
		assert.equal(result.feedback.length, 1);
		assert.doesNotMatch(JSON.stringify(result.feedback), /synthetic command|deploymentScript|plain description/);
	}
});

test('requires a valid stable ID, nonempty text body, and an actual private feedback writer', async () => {
	for (const submission of [{ ...base, id: '../secret' }, { ...base, content: '   ' }]) {
		const result = await prepareRelease({ submissions: [submission], authorizedVersions: { [submission.id]: 'v1' }, privateFeedback: async () => {} });
		assert.deepEqual(result.entries, []);
		assert.equal(result.feedback.length, 1);
	}
	const rejected = await prepareRelease({ submissions: [{ ...base, content: 'Synthetic Companion Name' }], authorizedVersions: { 'entry-1': 'v1' }, privateTerms: ['Synthetic Companion Name'] });
	assert.deepEqual(rejected, { state: 'retry', entries: [], feedback: [] });
});

test('content rejection stays private and corrected Draft remains excluded until explicitly Ready again', async () => {
	const writes = [];
	const rejected = await prepareRelease({ submissions: [{ ...base, content: 'Synthetic Companion Name' }], authorizedVersions: { 'entry-1': 'v1' }, privateTerms: ['Synthetic Companion Name'], privateFeedback: async (feedback) => writes.push(feedback) });
	assert.equal(writes.length, 1);
	assert.deepEqual(writes[0], { submissionId: 'entry-1', status: 'Needs Revision', feedback: 'Periksa kembali naskah: ada nama atau identitas pribadi yang perlu disamarkan.' });
	const correctedDraft = await prepareRelease({ submissions: [{ ...base, status: 'Draft', version: 'v2', content: 'Versi yang sudah disamarkan.' }], authorizedVersions: { 'entry-1': 'v2' } });
	assert.deepEqual(correctedDraft.entries, []);
	assert.deepEqual(correctedDraft.feedback, []);
});

test('validator outage holds every entry and does not blame the submission', async () => {
	const result = await prepareRelease({ submissions: [base], authorizedVersions: { 'entry-1': 'v1' }, validator: async () => { throw new Error('secret diagnostic'); } });
	assert.deepEqual(result.entries, []);
	assert.equal(result.state, 'retry');
	assert.deepEqual(result.feedback, []);
	assert.doesNotMatch(JSON.stringify(result), /secret diagnostic/);
});

test('malformed validator output fails closed', async () => {
	const result = await prepareRelease({ submissions: [base], authorizedVersions: { 'entry-1': 'v1' }, validator: async () => undefined });
	assert.deepEqual(result, { state: 'retry', entries: [], feedback: [] });
	const inheritedAuthorization = Object.create({ 'entry-1': 'v1' });
	const inherited = await prepareRelease({ submissions: [base], authorizedVersions: inheritedAuthorization });
	assert.deepEqual(inherited, { state: 'retry', entries: [], feedback: [] });
	const inheritedFinding = await prepareRelease({ submissions: [base], authorizedVersions: { 'entry-1': 'v1' }, validator: async () => ({ code: 'toString' }) });
	assert.deepEqual(inheritedFinding, { state: 'retry', entries: [], feedback: [] });
});

test('private feedback write failure is technical retry and never leaks content', async () => {
	const result = await prepareRelease({ submissions: [{ ...base, content: 'Synthetic Companion Name private text' }], authorizedVersions: { 'entry-1': 'v1' }, privateTerms: ['Synthetic Companion Name'], privateFeedback: async () => { throw new Error('private API response'); } });
	assert.deepEqual(result.entries, []);
	assert.equal(result.state, 'retry');
	assert.deepEqual(result.feedback, []);
	assert.doesNotMatch(JSON.stringify(result), /Synthetic|private API/);
});
