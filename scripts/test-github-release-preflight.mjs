import { test } from 'node:test';
import assert from 'node:assert/strict';
import { waitForMergedPr } from '../publisher/github-release.mjs';

const commit='e'.repeat(40), repo='radenpioneer/gita-diary';
const match={number:6,merged_at:'2026-12-14T00:00:00Z',merge_commit_sha:commit,base:{ref:'main',repo:{full_name:repo}}};

test('waits for GitHub to associate exactly one merged PR with the exact main commit',async()=>{
	let reads=0, delays=0;
	const number=await waitForMergedPr({commit,repo,read:async()=>++reads===2?[match]:[],pause:async()=>{delays++;}});
	assert.equal(number,6);
	assert.equal(reads,2);
	assert.equal(delays,1);
});

test('rejects ambiguous merge associations and non-matching branches',async()=>{
	await assert.rejects(waitForMergedPr({commit,repo,read:async()=>[match,{...match,number:7}],pause:async()=>assert.fail('do not retry ambiguity')}),/ambiguous/);
	let reads=0;
	await assert.rejects(waitForMergedPr({commit,repo,read:async()=>{reads++;return [{...match,base:{...match.base,ref:'planning'}}];},pause:async()=>{}}),/exact merged PR/);
	assert.equal(reads,4);
});
