import { InputMeter, speechText } from '../src/features/voice/core/speech.ts';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Conversation, utf8Chunks } from '../src/features/voice/core/conversation.ts';
import { FakeClock, drain } from './helpers.ts';
import type { Event, Message } from '../src/features/voice/core/types.ts';
function harness(memory = true, delegate: (signal: AbortSignal) => Promise<string> = async () => 'reply',
  quiet: () => Promise<void> = async () => {}) {
  const clock = new FakeClock(), sent: Event[] = [], saved: string[] = [], errors: string[] = [], gates: boolean[] = [];
  const requests: Message[][] = [];
  const conversation = new Conversation({
    clock, memory, quiet,
    delegate: (messages, signal) => { requests.push(messages); return delegate(signal); },
    send: event => { sent.push(event); return true; },
    gate: value => gates.push(value), caption: () => {}, saveUser: text => saved.push(text), fail: text => errors.push(text),
  });
  return {clock, sent, saved, errors, gates, requests, conversation};
}
const notice = (id: string) => ({type:'session.delegation.created', delegation:{id, target:'client'}});
const delta=(id:string,text:string,start:number)=>({type:'session.input_transcript.delta',event_id:id,delta:text,start_ms:start,end_ms:start+20});
test('reorders timestamped deltas, ignores duplicate ids, persists final user text once',()=>{const h=harness(true);h.conversation.accept(delta('b','반가워',20));h.conversation.accept(delta('a','안녕 ',0));h.conversation.accept(delta('b','반가워',20));assert.deepEqual(h.conversation.contextMessages(),[{role:'user',content:'안녕 반가워'}]);h.conversation.close();h.conversation.close();assert.deepEqual(h.saved,['안녕 반가워']);});
test('commentary chunks preserve Korean and emoji within data-channel UTF-8 budget',()=>{const text='안녕하세요🙂'.repeat(100);const chunks=utf8Chunks(text);assert.equal(chunks.join(''),text);assert.ok(chunks.every(c=>new TextEncoder().encode(c).length<=440));});
test('ambient labels, including an unfinished lip smack, never create a turn', async () => {
  const h = harness(true);
  for (const [i, text] of ['[', 'lip', ' smack', ']', ' [silence]', ' (숨소리)', ' [lip smack'].entries()) {
    h.conversation.accept(delta(String(i), text, i * 50));
    await h.clock.advance(450);
  }
  h.conversation.accept({type:'session.delegation.created', delegation:{id:'noise',target:'client'}});
  await h.clock.advance(3000);
  h.conversation.close();
  assert.deepEqual(h.conversation.contextMessages(), []);
  assert.deepEqual([h.sent, h.gates, h.saved, h.errors], [[], [], [], []]);
});

test('short replies survive adjacent sound labels and are sent once', async () => {
  for (const word of ['응', '어', '네', '아니', '아', '음']) {
    const h = harness(true);
    h.conversation.accept(delta('a', '[lip smack]', 0));
    h.conversation.accept(delta('b', word, 80));
    h.conversation.accept(delta('c', ' [breathing]', 100));
    assert.deepEqual(h.conversation.contextMessages(), [{role:'user', content:word}]);
    await h.clock.advance(400);
    h.conversation.close();
    assert.deepEqual(h.gates, []);
    assert.deepEqual(h.sent, []);
    assert.deepEqual(h.saved, [word]);
  }
});

test('noise cannot interrupt context lookup, extend speech or replay a finished reply', async () => {
  const h = harness(true);
  h.conversation.accept(delta('a', '내일 날씨 알려줘', 0));
  await h.clock.advance(400);
  h.conversation.accept(delta('b', '[typing]', 500));
  await h.clock.advance(2100);
  assert.deepEqual(h.saved, ['내일 날씨 알려줘']);
  h.conversation.accept(delta('c', '[background noise]', 3000));
  h.conversation.accept({type:'session.delegation.created', delegation:{id:'ambient', target:'client'}});
  await h.clock.advance(3000);
  h.conversation.close();
  assert.deepEqual(h.gates, [true, false]);
  assert.deepEqual(h.saved, ['내일 날씨 알려줘']);
});

test('a short prefix grows into a real request, preserving the spoken word 침묵', async () => {
  const h = harness(true);
  h.conversation.accept(delta('a', '어', 0));
  assert.deepEqual(h.gates, []);
  h.conversation.accept(delta('b', ' 근데 침묵이 무슨 뜻이야?', 30));
  await h.clock.advance(400);
  assert.deepEqual(h.gates, [true]);
  await h.clock.advance(800);
  assert.equal(h.requests[0][0].content, '어 근데 침묵이 무슨 뜻이야?');
  h.conversation.close();
  assert.deepEqual(h.saved, ['어 근데 침묵이 무슨 뜻이야?']);
});

test('unfinished labels do not consume an adjacent Korean reply', () => {
  assert.equal(speechText('[lip smack응'), '응');
  assert.equal(speechText('[lip smack 어'), '어');
  assert.equal(speechText('이건 [중요] 표시야'), '이건 [중요] 표시야');
});

test('a steady noise floor settles without hiding a brief change in the meter', () => {
  const meter = new InputMeter();
  for (let i = 0; i < 20; i++) meter.sample(0.02);
  assert.equal(meter.sample(0.023), 0);
  assert.ok(meter.sample(0.06) > 0);
  assert.equal(meter.sample(0.019), 0);
});

test('two quick acknowledgments, a fragmented sentence and a follow-up stay distinct', async () => {
  const h = harness();
  const output = (id: string, text: string, at: number) =>
    h.conversation.accept({...delta(id, text, at), type:'session.output_transcript.delta'});
  h.conversation.accept(delta('1', '응', 0));
  output('2', '진짜?', 200);
  h.conversation.accept(delta('3', '어', 500));
  output('4', '주말에는?', 800);
  h.conversation.accept(delta('5', '친구랑', 1000));
  await h.clock.advance(1100);
  output('early', '아직 끝나지 않은 답', 1500);
  h.conversation.accept(delta('6', ' 바다 보러 가', 2100));
  await h.clock.advance(1199);
  assert.equal(h.sent.length, 0);
  assert.equal(h.requests.length, 0);
  await h.clock.advance(1);
  assert.deepEqual(h.gates, [true, false]);
  assert.deepEqual(h.sent, [{type:'session.commentary.append', delegation_id:null, content:'reply'}]);
  output('7', '바다 좋지', 3400);
  h.conversation.accept(delta('8', '근데 비가 온대', 3600));
  await h.clock.advance(1200);
  assert.deepEqual(h.requests[1].map(m => m.content), ['응','진짜?','어','주말에는?','친구랑 바다 보러 가','바다 좋지','근데 비가 온대']);
  assert.deepEqual(h.saved, ['응','어','친구랑 바다 보러 가','근데 비가 온대']);
  h.conversation.close();
});

test('notices during lookup attach once and late notices do not repeat the turn', async () => {
  let resolve!: (text: string) => void;
  const h = harness(false, () => new Promise(r => { resolve = r; }));
  h.conversation.accept(notice('first'));
  h.conversation.accept(delta('1','오늘 어땠어',0));
  await h.clock.advance(1200);
  h.conversation.accept(notice('second'));
  h.conversation.accept(notice('first'));
  resolve('좋았어');
  await drain();
  h.conversation.accept(notice('late'));
  await h.clock.advance(3000);
  assert.equal(h.requests.length, 1);
  assert.deepEqual(h.sent, [{type:'session.commentary.append', delegation_id:'second', content:'좋았어'}]);
  assert.deepEqual(h.saved, []);
  h.conversation.close();
});

test('new input cancels a stale answer even when the server ignores abort', async () => {
  let finish!: (text: string) => void;
  let previous!: AbortSignal;
  const h = harness(true, signal => new Promise(r => { previous = signal; finish = r; }));
  h.conversation.accept(delta('1','내일',0));
  await h.clock.advance(1200);
  h.conversation.accept(delta('2',' 뭐 해?',1300));
  assert.ok(previous.aborted);
  finish('잘못된 답');
  await drain();
  assert.deepEqual(h.gates,[true]);
  assert.equal(h.sent.length,0);
  await h.clock.advance(1200);
  finish('새 답');
  await drain();
  assert.deepEqual(h.sent.map(e => e.content),['새 답']);
  assert.deepEqual(h.gates,[true,false]);
  h.conversation.close();
});

test('stop while draining old audio prevents playback and release', async () => {
  let quiet!: () => void;
  const h = harness(true, async () => '답', () => new Promise(r => { quiet = r; }));
  h.conversation.accept(delta('1','오늘 피곤해',0));
  await h.clock.advance(1200);
  h.conversation.close();
  quiet();
  await drain();
  assert.deepEqual(h.gates,[true]);
  assert.deepEqual(h.sent,[]);
  assert.deepEqual(h.errors,[]);
});

test('failed lookup cannot release unapproved audio', async () => {
  const h = harness(true, async () => { throw new Error('조회 실패'); });
  h.conversation.accept(delta('1','오늘 피곤해',0));
  await h.clock.advance(3000);
  assert.deepEqual(h.errors,['조회 실패']);
  assert.deepEqual(h.gates,[true]);
  assert.deepEqual(h.sent,[]);
  h.conversation.close();
});

test('client delegation shortens only the current stable input and never repeats lookup', async () => {
  const h = harness();
  h.conversation.accept(delta('1', '어디 갈까?', 0));
  await h.clock.advance(350);
  h.conversation.accept(notice('first'));
  await h.clock.advance(299);
  assert.equal(h.requests.length, 0);
  await h.clock.advance(1);
  assert.equal(h.sent[0].delegation_id, 'first');
  h.conversation.accept(notice('first'));
  await h.clock.advance(1200);
  assert.equal(h.requests.length, 1);
  h.conversation.close();
});

test('more speech after an early notice restores the full transcription window', async () => {
  const h = harness();
  h.conversation.accept(delta('1', '내일', 0));
  h.conversation.accept(notice('first'));
  await h.clock.advance(600);
  h.conversation.accept(delta('2', ' 뭐 해?', 600));
  await h.clock.advance(1199);
  assert.equal(h.requests.length, 0);
  await h.clock.advance(1);
  assert.deepEqual(h.requests, [[{role:'user',content:'내일 뭐 해?'}]]);
  h.conversation.close();
});
