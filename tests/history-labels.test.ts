import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import test from 'node:test';
import {conversationDate, startsLocalDay} from '../src/features/chat/conversation-date.ts';
import {historyMessageId, marksConversationStart, messageOrigin} from '../src/features/history/message-origin.ts';

test('history UUIDs distinguish a new visit or call from its following messages after sync', () => {
  for (const origin of ['text', 'textStart', 'voice', 'voiceStart'] as const) {
    const id = historyMessageId(randomUUID(), origin);
    assert.match(id, /^[0-9a-f]{8}-[0-9a-f]{4}-8[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
    assert.equal(messageOrigin(id), origin.startsWith('text') ? 'text' : 'voice');
    assert.equal(marksConversationStart(id), origin.endsWith('Start'));
  }
  const legacy = '00000000-0000-4e21-8000-000000000001';
  assert.equal(messageOrigin(legacy), undefined);
  assert.equal(marksConversationStart(legacy), false);
});

test('date labels appear once per local day, including across pauses and midnight', () => {
  const at = new Date(2026, 11, 8, 17, 5).getTime();
  assert.equal(startsLocalDay(at), true);
  assert.equal(startsLocalDay(at, at - 29 * 60000), false);
  assert.equal(startsLocalDay(at, at - 12 * 3600000), false);
  const midnight = new Date(2026, 11, 8).getTime();
  assert.equal(startsLocalDay(midnight, midnight - 1), true);
  assert.deepEqual(conversationDate(at, new Date(at)), {day: '화요일', time: '오후 5:05'});
  assert.match(conversationDate(new Date(2025, 11, 8).getTime(), new Date(at)).day, /2025/);
});
