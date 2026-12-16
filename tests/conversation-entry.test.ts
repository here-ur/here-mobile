import assert from 'node:assert/strict';
import {test} from 'node:test';
import {conversationConsent} from '../src/features/auth/conversation-consent.ts';
import {isVoiceQuota, percentLeft} from '../src/features/voice/core/quota.ts';

test('entry shares a warm consent request only within the same session', async () => {
  let count = 0;
  const consent = conversationConsent(async () => { count++; return false; });
  assert.deepEqual(await Promise.all([consent.check(), consent.check()]), [true, true]);
  assert.equal(await consent.check(), true);
  assert.equal(count, 1);
  let required = true;
  const other = conversationConsent(async () => required);
  assert.equal(await other.check(), false);
  required = false;
  assert.equal(await other.check(), true);
});

test('remaining percentages use the current week and preserve nonzero seconds', () => {
  const day = {limit_seconds:600, used_seconds:0};
  assert.equal(isVoiceQuota({day,month:day}), false);
  assert.equal(isVoiceQuota({day,week:day}), true);
  assert.deepEqual([0, 450, 899, 899.5, 905].map(used_seconds =>
    percentLeft({limit_seconds:900, used_seconds})), ['100%', '50%', '<1%', '0%', '0%']);
});
