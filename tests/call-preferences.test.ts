import {test} from 'node:test';
import assert from 'node:assert/strict';
import {CallPreferences} from '../src/features/voice/core/call-preferences.ts';

const message = (id: string, content = id) => ({id, at:1, role:'user' as const, content});

test('a deleted preference overrides the session value even for a short reply', () => {
  const call = new CallPreferences();
  call.accept({learned_preferences:{support:'listen_first'}}, [], call.beginLookup());
  call.record(message('delete', '대화 방식에 대해 기억해 둔 거 지워 줘.'));
  const submitted = call.beginLookup();
  assert.deepEqual(JSON.parse(call.forShortReply()), {context:{learned_preferences:{}}});
  call.accept({learned_preferences:{}, chat_summary:'private previous facts'}, ['delete'], submitted);
  assert.deepEqual(JSON.parse(call.forShortReply()), {context:{learned_preferences:{}}});
  call.accept({}, undefined, call.beginLookup());
  assert.deepEqual(JSON.parse(call.forShortReply()), {context:{learned_preferences:{}}});
  assert.equal(call.beginLookup()[0].id, 'delete');
  call.acknowledge('delete');
  assert.deepEqual(call.beginLookup(), []);
});

test('caps pending source text and only prunes turns that were actually classified in that request', () => {
  const call = new CallPreferences();
  call.record({...message('assistant'), role:'assistant'});
  for (let i = 1; i <= 4; i++) call.record(message(String(i), '😀'.repeat(3500)));
  const submitted = call.beginLookup();
  assert.deepEqual(submitted.map(turn => turn.id), ['2','3','4']);
  assert.equal(submitted.reduce((n, turn) => n + turn.content.length, 0), 21000);
  call.record(message('arrivedAfterRequest'));
  call.acknowledge('2');
  call.accept({}, ['2','3'], submitted);
  assert.deepEqual(call.beginLookup().map(turn => turn.id), ['1','3','arrivedAfterRequest']);
  call.accept({}, undefined, call.beginLookup()); // older server did not classify these
  for (let i = 5; i <= 34; i++) call.record(message(String(i)));
  const next = call.beginLookup();
  assert.equal(next.length, 16);
  assert.equal(next[0].id, '3'); // preserve a classified change while ordinary speech fills the window
  assert.equal(next.at(-1)?.id, '34');
});

test('짧은 맞장구에는 확인된 말투와 호칭·농담 경계만 이어 받고 임의의 문자열을 거른다', () => {
  const call = new CallPreferences();
  const learned = {speech:'polite',address:'omit',humor:'off'};
  call.accept({learned_preferences:{...learned,name:'private'},chat_summary:'private'}, [], call.beginLookup());
  assert.deepEqual(JSON.parse(call.forShortReply()), {context:{learned_preferences:learned}});
  call.accept({learned_preferences:{speech:'raw text'}}, [], call.beginLookup());
  assert.deepEqual(JSON.parse(call.forShortReply()), {context:{learned_preferences:{}}});
});

test('호칭을 일부만 거절해도 짧은 대답에서 다른 대화 선호가 사라지지 않는다', () => {
  const call = new CallPreferences();
  for (const address of ['profile_only', 'omit_profile']) {
    const learned = {speech:'polite', address, humor:'no_teasing'};
    call.accept({learned_preferences:{...learned, name:'private'}, chat_summary:'private'}, [], call.beginLookup());
    assert.deepEqual(JSON.parse(call.forShortReply()), {context:{learned_preferences:learned}});
  }
  call.accept({learned_preferences:{address:'unsanitized', speech:'polite'}}, [], call.beginLookup());
  assert.deepEqual(JSON.parse(call.forShortReply()), {context:{learned_preferences:{}}});
});
