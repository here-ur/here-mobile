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
  return {client: new ChatClient(d), d, uploads, saved: () => saved, generation: () => generation, reply: (reply = '답변') => respond({reply, assistantAt: 100, crisis: false, suggest: false}), failSave: (value = true) => {failSave = value;}, failUpload: (value: boolean) => {failUpload = value;}, server: (messages: unknown[]) => {serverMessages = messages;}};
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

test('offline history sync retries silently with backoff and never regenerates', async t => {
  t.mock.timers.enable({apis: ['setTimeout']});
  const h = setup(); await h.client.load(); h.failUpload(true);
  const sent = h.client.send('첫 이야기'); await tick(); h.reply(); await sent;
  assert.equal(h.client.snapshot().warning, '');
  t.mock.timers.tick(1999); await tick(); assert.equal(h.uploads.length, 1);
  t.mock.timers.tick(1); await tick(); assert.equal(h.uploads.length, 2);
  h.failUpload(false);
  t.mock.timers.tick(3999); await tick(); assert.equal(h.uploads.length, 2);
  t.mock.timers.tick(1); await tick();
  assert.equal(h.uploads.length, 3);
  assert.deepEqual(h.uploads[0], h.uploads[2]);
  assert.equal(h.generation(), 1);
  assert.equal(h.saved()?.outbox.length, 0);
  t.mock.timers.tick(120000); await tick(); assert.equal(h.uploads.length, 3);
});

test('disposing cancels retries and reloading drains the original account queue', async t => {
  t.mock.timers.enable({apis: ['setTimeout']});
  const h = setup(); await h.client.load(); h.failUpload(true);
  const sent = h.client.send('저장 대기'); await tick(); h.reply(); await sent;
  h.client.dispose(); h.failUpload(false);
  t.mock.timers.tick(60000); await tick(); assert.equal(h.uploads.length, 1);
  const restored = new ChatClient(h.d); await restored.load();
  assert.equal(h.saved()?.outbox.length, 0);
  assert.deepEqual(h.uploads[0], h.uploads[1]);
  assert.equal(h.generation(), 1);
});

test('a disk failure after generation stays visible until local recovery', async t => {
  t.mock.timers.enable({apis: ['setTimeout']});
  const h = setup(); await h.client.load();
  const sent = h.client.send('기록'); await tick(); h.failSave(); h.reply(); await sent;
  assert.match(h.client.snapshot().warning, /기기에/);
  h.failSave(false); t.mock.timers.tick(2000); await tick();
  assert.equal(h.client.snapshot().warning, '');
  assert.equal(h.saved()?.messages.length, 2);
  assert.equal(h.saved()?.outbox.length, 0);
  assert.equal(h.generation(), 1);
});

test('a greeting preserves prior turns and conveys elapsed minutes without timestamps in model messages', async () => {
  const h = setup();
  const prior = [
    {role:'user', id:'u', content:'오랜만에 내 앱 만들고 있어', at:Date.now()-91000},
    {role:'assistant', id:'a', content:'무슨 앱이야?', at:Date.now()-90000},
  ];
  h.server(prior);
  let payload: unknown;
  const client = new ChatClient({...h.d, request: async (path, body) => {
    if (path === '/api/chat') payload = body;
    return h.d.request(path, body);
  }});
  await client.load();
  const sent = client.send('안녕'); await tick(); h.reply(); await sent;
  assert.partialDeepStrictEqual(payload, {gapMinutes:1, previousMessages:[], messages:[...prior.map(({role,content})=>({role,content})), {role:'user', content:'안녕'}]});
});

test('next-day greetings and follow-ups keep previous voice topics in previousMessages after reload', async t => {
  const now = new Date(2026, 11, 10, 9).valueOf();
  t.mock.timers.enable({apis:['Date'], now});
  const h = setup();
  const earlier = {id:'00000000-0000-8e20-8000-000000000000',role:'user',content:'요즘 사람들과 얘기할 일이 있어',at:now - 20 * 3600_000};
  const noise = {id:'legacy',role:'user',content:'[lip smack',at:now - 60_000};
  h.server([earlier, noise]);
  const requests: {messages: {content: string}[]; previousMessages?: {content: string}[]; gapMinutes?: number}[] = [];
  const d = {...h.d, request: async (path: string, body: unknown, signal: AbortSignal) => {
    if (path !== '/api/chat') return h.d.request(path, body);
    requests.push(body as typeof requests[number]);
    return {reply:'왔어?', crisis:false, suggest:false, assistantAt:Date.now()+1};
  }};
  let client = new ChatClient(d);
  await client.load();
  await client.send('ㅎㅇ');
  assert.deepEqual(requests[0].messages.map(m => m.content), ['ㅎㅇ']);
  assert.deepEqual(requests[0].previousMessages?.map(m => m.content), [earlier.content]);
  assert.equal(requests[0].gapMinutes, 1200);
  assert.ok(client.snapshot().messages.some(m => m.content === '[lip smack'));
  client.dispose();
  t.mock.timers.tick(5000);
  client = new ChatClient(d);
  await client.load();
  await client.send('뭐해');
  assert.deepEqual(requests[1].messages.map(m => m.content), ['ㅎㅇ','왔어?','뭐해']);
  assert.deepEqual(requests[1].previousMessages?.map(m => m.content), [earlier.content]);
  t.mock.timers.tick(5000);
  await client.send('어제 내가 누구랑 얘기한다고 했더라?');
  assert.deepEqual(requests[2].previousMessages?.map(m => m.content), [earlier.content]);
  client.dispose();
});

test('elapsed time segments survive paging and preserve immediate midnight continuity', () => {
  const midnight = new Date(2026, 11, 10, 0).valueOf();
  const user = (id: string, content: string, at: number) => ({id,role:'user' as const,content,at});
  const before = user('a','자러 가려고',midnight-60000);
  const after = user('b','아직 안 잤어',midnight+60000);
  assert.deepEqual(chatContext([before,after]).map(m=>m.content),[before.content,after.content]);
  assert.deepEqual(chatContext([before,{...after,at:midnight+30*60000}]).map(m=>m.content),[after.content]);
  assert.deepEqual(chatContext([after,{...before,at:after.at+240*60000}]).map(m=>m.content),[before.content]);
  const prefix = Array.from({length:100}, (_,i)=>user(String(i),'이전 기록',before.at-100*3600_000+i));
  assert.deepEqual(chatContext([...prefix,before,after]), chatContext([before,after]));
});

test('voice-only annotations are omitted from context while typed and quoted examples survive', () => {
  const row = (id: string, content: string, at: number) => ({id, content, at, role:'user' as const});
  const text = row('00000000-0000-8e10-8000-000000000000','[lip smack]',0);
  const voice = row('00000000-0000-8e20-8000-000000000001','[noise]',1);
  const quote = row('old', '“[lip smack]”이라고 적혀 있었어',2);
  const current = row('unknown', '[lip smack',3);
  assert.deepEqual(chatContext([text,voice,{...voice,role:'assistant',content:'[silence]'},quote,current]).map(m=>m.content),[text.content,quote.content,current.content]);
});

test('queued chat stays editable and sends each turn once with the preceding answer', async () => {
  const h = setup();
  const payloads: string[][] = [];
  const client = new ChatClient({...h.d, request: (path, body) => {
    if (path === '/api/chat') payloads.push((body as {messages:{content:string}[]}).messages.map(m => m.content));
    return h.d.request(path, body);
  }});
  await client.load();
  assert.ok(client.enqueue('아까'));
  assert.ok(client.enqueue('친구 만났어'));
  assert.ok(client.enqueue('진짜 오랜만이야'));
  client.setDraft('아직 쓰는 중');
  await tick();
  assert.deepEqual(h.saved()?.queued?.map(m => m.content), ['친구 만났어','진짜 오랜만이야']);
  assert.deepEqual(payloads, [['아까']]);
  h.reply('응'); await tick();
  assert.equal(client.snapshot().sending, true);
  assert.deepEqual(payloads[1], ['아까','응','친구 만났어']);
  h.reply('얼마 만이야?'); await tick();
  assert.deepEqual(payloads[2], ['아까','응','친구 만났어','얼마 만이야?','진짜 오랜만이야']);
  h.reply('반가웠겠다'); await tick();
  assert.equal(client.getDraft(), '아직 쓰는 중');
  assert.equal(h.generation(), 3);
  assert.equal(h.uploads.length, 3);
  assert.equal(client.snapshot().sending, false);
  const saved = h.saved()!;
  assert.deepEqual(saved.queued, []);
  assert.equal(new Set(saved.messages.map(m => m.id)).size, 6);
  assert.deepEqual(saved.messages.map(m => m.content), [...payloads[2],'반가웠겠다']);
  assert.ok(saved.messages.every((m,i) => !i || m.at > saved.messages[i-1].at));
});

test('a restart never duplicates an uncertain turn or silently sends the rest', async () => {
  const h = setup();
  await h.client.load();
  h.client.enqueue('먼저'); h.client.enqueue('그리고'); await tick();
  h.client.dispose();
  h.reply(); await tick();
  const restored = new ChatClient(h.d); await restored.load();
  restored.resumeQueue(); await tick();
  assert.equal(h.generation(), 1);
  assert.deepEqual(restored.snapshot().queued.map(m => m.content), ['그리고']);
  await restored.releasePending();
  restored.resumeQueue(); restored.resumeQueue(); await tick();
  assert.equal(h.generation(), 2);
  h.reply(); await tick();
  assert.equal(h.uploads.length, 1);
  assert.deepEqual(h.saved()?.queued, []);
});

test('a rejected turn pauses the queue, and cancellation preserves the draft and later messages', async () => {
  const h = setup();
  let rejected = false;
  const c = new ChatClient({...h.d, request: async (path, body) => {
    if (path === '/api/chat' && !rejected) { rejected = true; throw new ChatRequestError('한도',429); }
    return h.d.request(path, body);
  }});
  await c.load();
  c.enqueue('첫 글'); c.enqueue('두 번째'); c.setDraft('쓰는 중'); await tick();
  assert.equal(h.generation(), 0);
  assert.deepEqual(h.saved()?.queued?.map(m => m.content), ['첫 글','두 번째']);
  await c.discardWaiting(c.snapshot().queued[0].id);
  c.resumeQueue(); await tick(); h.reply(); await tick();
  assert.equal(c.getDraft(), '쓰는 중');
  assert.deepEqual(h.saved()?.messages.map(m => m.content), ['두 번째','답변']);
});
