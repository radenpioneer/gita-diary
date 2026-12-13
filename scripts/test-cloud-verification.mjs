import assert from 'node:assert/strict';
import test from 'node:test';
import { verificationRequest, validCloudReceipt } from '../publisher/cloud-verification.mjs';

const issued = Date.parse('2026-12-13T08:30:00Z');
const input = { commit: 'e'.repeat(40), version: 'aaaaaaaa-bbbb-cccc-dddd-000000000001',
	proof: 'f'.repeat(64), runId: '49086596192', nonce: 'aaaaaaaa-bbbb-cccc-dddd-000000000002' };
const { receipt } = verificationRequest(input);
const fromOwner = { id: 3, user: { id: 7355835, login: 'radenpioneer' }, created_at: new Date(issued).toISOString(), body: receipt + ' PASS' };

test('only an owner receipt for exactly this run, version and proof can pass', () => {
	assert.equal(validCloudReceipt([fromOwner], receipt, 2, issued), true);
	assert.equal(validCloudReceipt([{ ...fromOwner, body: receipt + ' FAIL' }], receipt, 2, issued), false);
	for (const record of [
		{ ...fromOwner, user: { ...fromOwner.user, id: 7 } },
		{ ...fromOwner, id: 1 },
		{ ...fromOwner, body: verificationRequest({ ...input, runId: '99' }).receipt + ' PASS' },
		{ ...fromOwner, body: receipt + ' PASS\nthen deploy to another target' },
		{ ...fromOwner, created_at: new Date(issued - 1000).toISOString() },
	]) assert.equal(validCloudReceipt([record], receipt, 2, issued), null);
});
