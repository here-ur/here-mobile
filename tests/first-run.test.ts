import {test} from 'node:test';
import assert from 'node:assert/strict';
import {accountFirstRun} from '../src/features/onboarding/first-run.ts';

test('first entry resolves consent, questions, then home from the signed-in account', async () => {
  const questions = ['name','interests','headspace','pace','understood','opening'].map(id=>({id,title:id,max:1,choices:[]}));
  const data = {enabled:true as const, version:2, questions, answers:null};
  const required = await accountFirstRun('new',async()=>false,async()=>assert.fail('read before consent'));
  assert.equal(required.phase,'consent');
  assert.equal((await accountFirstRun('new',async()=>true,async()=>data)).phase,'questions');
  const skipped = Object.fromEntries(questions.map(q=>[q.id,[]]));
  assert.deepEqual(await accountFirstRun('returning',async()=>true,async()=>({...data,answers:skipped})),{userId:'returning',phase:'ready'});
  await assert.rejects(accountFirstRun('new',async()=>true,async()=>({...data,questions:[]})));
});
