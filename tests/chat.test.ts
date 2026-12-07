import test from 'node:test';
import assert from 'node:assert/strict';
import { ChatClient, ChatRequestError, chatContext, type ChatDocument, type PendingTurn } from '../src/features/chat/client.ts';

function setup() {
  let saved: ChatDocument | null = null, failSave = false, failUpload = false, generation = 0, serial = 0;
  const uploads: unknown[] = []; let serverMessages: unknown[] = [];
  let respond: (value: Record<string, unknown>) => void = () => {};
  const d = {
    uuid: () => `id-${++serial}`,
    store: {load: async () => saved, save: async (value: ChatDocument) => {if (failSave) throw Error('disk'); saved = structuredClone(value);}},
    request: async (path: string, body: unknown) => {
      if (path.startsWith('/api/conversations') && body === undefined) return {messages: serverMessages, cursor: null};
      if (path === '/api/chat') {generation++; return await new Promise<Record<string, unknown>>(resolve => {respond = resolve;});}
      uploads.push(structuredClone(body)); if (failUpload) throw Error('network'); return {saved: true};
    },
  };
  return {client: new ChatClient(d), d, uploads, saved: () => saved, generation: () => generation, reply: (reply = '답변') => respond({reply, assistantAt: 100, crisis: false, suggest: false}), failSave: () => {failSave = true;}, failUpload: (value: boolean) => {failUpload = value;}, server: (messages: unknown[]) => {serverMessages = messages;}};
}
const tick = () => new Promise(resolve => setImmediate(resolve));
test('a turn is durably stored before generation; double send cannot generate twice', async () => {
  const h = setup(); await h.client.load();
  const first = h.client.send('오늘 산책했어'); await tick();
  assert.equal(h.saved()?.messages[0].content, '오늘 산책했어'); assert.ok(h.saved()?.pending);
  assert.equal(await h.client.send('중복'), false); assert.equal(h.generation(), 1);
  h.reply(); await first;
  assert.equal(h.client.snapshot().messages.length, 2); assert.equal(h.saved()?.pending, null); assert.equal(h.client.snapshot().outbox.length, 0);
});
test('failed local persistence never sends a generation request', async () => {
  const h = setup(); await h.client.load(); h.failSave();
  assert.equal(await h.client.send('저장 실패'), false); assert.equal(h.generation(), 0); assert.equal(h.client.snapshot().messages.length, 0);
});
test('upload retry preserves exact reply IDs and timestamps without regenerating', async () => {
  const h = setup(); await h.client.load(); h.failUpload(true);
  const sent = h.client.send('첫 이야기'); await tick(); h.reply(); await sent;
  assert.equal(h.saved()?.outbox.length, 1); h.failUpload(false); await h.client.flush();
  assert.deepEqual(h.uploads[0], h.uploads[1]); assert.equal(h.generation(), 1); assert.equal(h.saved()?.outbox.length, 0);
});
test('reload reconciles an uncertain response from server history and never regenerates it', async () => {
  const h = setup(); await h.client.load(); void h.client.send('기록 확인'); await tick();
  const pending = h.saved()?.pending as PendingTurn;
  h.client.dispose();
  h.server([{id: pending.userMessageId, role: 'user', content: '기록 확인', at: pending.userAt}, {id: pending.assistantMessageId, role: 'assistant', content: '저장된 답변', at: pending.userAt+1}]);
  const restored = new ChatClient(h.d); await restored.load();
  assert.equal(restored.snapshot().pending, null); assert.equal(restored.snapshot().messages.length, 2); assert.equal(h.generation(), 1);
});
test('late response after account disposal cannot update or upload into another account', async () => {
  const h = setup(); await h.client.load(); const pending = h.client.send('계정 A'); await tick(); h.client.dispose(); h.reply(); await pending;
  assert.equal(h.uploads.length, 0); assert.equal(h.saved()?.messages.length, 1); assert.ok(h.saved()?.pending);
});
test('history context respects server character and message limits', () => {
  const rows = Array.from({length: 70}, (_, i) => ({id: String(i), role: 'user' as const, content: '한'.repeat(4000), at: i}));
  const context = chatContext(rows); assert.ok(context.length <= 60); assert.ok(context.reduce((n,m) => n+m.content.length, 0) <= 60000); assert.equal(context.at(-1)?.content, rows.at(-1)?.content);
});
test('a quota rejection keeps the draft retryable without leaving an uncertain turn', async () => {
  const h = setup(); const client = new ChatClient({...h.d, request: async (path, body) => {
    if (path === '/api/chat') throw new ChatRequestError('이용 한도에 도달했어요.', 429);
    return h.d.request(path, body);
  }});
  await client.load(); assert.equal(await client.send('보낼 글'), false);
  assert.equal(client.snapshot().pending, null); assert.equal(client.snapshot().messages.length, 0); assert.match(client.snapshot().error, /이용 한도/);
});
test('unknown network result remains pending and refresh does not retry generation', async () => {
  const h = setup(); let attempts = 0;
  const client = new ChatClient({...h.d, request: async (path, body) => {
    if (path === '/api/chat') { attempts++; throw Error('connection lost'); }
    return h.d.request(path, body);
  }});
  await client.load(); await client.send('보낸 글'); await client.refresh();
  assert.ok(client.snapshot().pending); assert.equal(attempts, 1); assert.equal(await client.send('중복 전송'), false);
  await client.releasePending(); assert.equal(client.snapshot().pending, null);
});
