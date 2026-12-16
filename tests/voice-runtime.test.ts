import { test } from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import { VoiceRuntime } from '../src/features/voice/core/runtime.ts';
import { checkAbort, HttpFailure, type Api,  type Event, type PendingCall, type VoiceStore, type Batch } from '../src/features/voice/core/types.ts';

import {FakeClock, drain} from './helpers.ts';
const hash = (value: string) => createHash('sha256').update(value).digest('hex');
const expectedSettings = {model:'gpt-realtime', voice:'marin', instructionsSha256:hash('서버 성격')};
const sessionCreated = {type:'session.created', session:{model:expectedSettings.model, instructions:'서버 성격', audio:{output:{voice:expectedSettings.voice},input:{transcription:{model:'gpt-4o-transcribe'},turn_detection:{create_response:false, interrupt_response:true}}}}};
function deferred<T>() { let resolve!:(value:T)=>void;let reject!:(error:Error)=>void;const promise=new Promise<T>((yes,no)=>{resolve=yes;reject=no;});return{promise,resolve,reject}; }
function harness(options: {sha256?:(value:string)=>Promise<string>;context?:(body: Event)=>Promise<Event>;offer?:()=>Promise<string>; attach?:()=>Promise<void>; consent?:()=>Promise<Event>;quota?:()=>Promise<Event>;begin?: (signal:AbortSignal)=>Promise<void>;create?:()=>Promise<Event>;status?:()=>Promise<Event>;pendingWrite?:()=>Promise<void>}={}) {
  const clock=new FakeClock(), requests:string[]=[], sent:Event[]=[], batches:Batch[]=[], muted:boolean[]=[];let pending:PendingCall|null=null;let closed=0,finished=0;
  let handler!:(event:Event)=>void;let id=0;let reserved=false;let known=true;
  const store:VoiceStore={pending:async()=>pending,setPending:async p=>{pending=p;await options.pendingWrite?.();},clearPending:async id=>{if(pending?.id===id)pending=null;},append:async b=>{batches.push(b);},first:async()=>batches[0]??null,acknowledge:async id=>{if(batches[0]?.id===id)batches.shift();}};
  const api:Api=async(_credentials,path,body)=>{requests.push(path);if(path==='/api/memory-consent')return options.consent?.()??{required:false};if(path==='/api/quota')return options.quota?.()??{voice:{active_call:reserved,call_limit_seconds:60}};if(path==='/api/live/manual')return options.create?.()??{...expectedSettings,sdp:'v=0 mock',memory:false,protocol:'realtime-manual-v1',openingInstructions:'안녕'};if(path.startsWith('/api/live/status')){if(options.status)return options.status();if(!known)throw new HttpFailure('missing',404);return{closed:false};}if(path==='/api/live/context')return options.context?.(body as Event)??{context:{chat_summary:''}};if(path==='/api/conversations')return{saved:true};return{};};
  const runtime=new VoiceRuntime({clock,sha256:options.sha256??(async value=>hash(value)),uuid:()=>`00000000-0000-4000-8000-${String(++id).padStart(12, '0')}`,api,store:async()=>store,host:{begin:options.begin??(async()=>{}),beginCleanup:async()=>{},finish:async()=>{finished++;},armDeadline:()=>{},onStop:()=>()=>{}},transport:handlers=>{handler=handlers.event;return{prepareOffer:options.offer??(async()=> 'v=0 offer'),attachMicrophone:options.attach??(async()=>{}),answer:async()=>{},send:event=>{sent.push(event);return true;},mute:value=>{muted.push(value);},gate:()=>{},levels:async()=>({input:0,output:0}),close:()=>{closed++;}};}});
  return{runtime,clock,requests,sent,batches,muted,start:()=>runtime.start('https://test.invalid','token','user',Date.now()/1000+3600),event:(e:Event)=>handler(e),pending:()=>pending,closed:()=>closed,finished:()=>finished,reserve:(value:boolean)=>{reserved=value;},known:(value:boolean)=>{known=value;}};
}
test('cancel while permission is pending never creates a call',async()=>{const gate=deferred<void>();const h=harness({begin:async signal=>{await gate.promise;checkAbort(signal);}});const starting=h.start();await drain();await h.runtime.stop();gate.resolve();await starting;await drain();assert.equal(h.requests.includes('/api/live/manual'),false);assert.equal((await h.runtime.snapshot()).phase,'ended');});
test('cancel during durable pending write clears a call that was never issued',async()=>{const gate=deferred<void>();const h=harness({pendingWrite:()=>gate.promise});const starting=h.start();await drain();await h.runtime.stop();gate.resolve();await starting;await drain();assert.equal(h.requests.includes('/api/live/manual'),false);assert.equal(h.pending(),null);assert.equal((await h.runtime.snapshot()).phase,'ended');});
test('stop during create releases hardware immediately, fences restart until server release',async()=>{const create=deferred<Event>();const h=harness({create:()=>create.promise});const starting=h.start();await drain();await h.runtime.stop();assert.equal(h.closed(),1);assert.ok(h.pending());await assert.rejects(h.start(),/정리/);h.reserve(true);create.resolve({sdp:'v=0 mock'});await starting;await drain();assert.equal((await h.runtime.snapshot()).phase,'ending');h.reserve(false);await h.clock.advance(1000);assert.equal((await h.runtime.snapshot()).phase,'ended');assert.equal(h.pending(),null);h.event(sessionCreated);await drain();assert.equal((await h.runtime.snapshot()).phase,'ended');});
test('lost create response plus missing ledger cannot be cleared by empty quota',async()=>{const h=harness({create:async()=>{throw new Error('network lost');}});h.known(false);await h.start();await drain();await h.clock.advance(1000);assert.equal(h.pending()?.uncertain,true);assert.equal((await h.runtime.snapshot()).phase,'ending');});
test('local monotonic deadline closes media without waiting for server',async()=>{const h=harness();await h.start();h.event(sessionCreated);await drain();await drain();await h.clock.advance(60_001);assert.equal(h.closed(),1);await drain();assert.equal((await h.runtime.snapshot()).phase,'ended');});

test('hangup closes media and releases the call even with a status check in flight', async () => {
  const status = deferred<Event>();
  const h = harness({status: () => status.promise});
  await h.start();
  h.event(sessionCreated);await drain();
  const stopped = h.runtime.stop();
  assert.equal(h.closed(), 1);
  await stopped;
  assert.ok(h.requests.includes('/api/live/close'));
  assert.equal(h.pending(), null);
  status.resolve({started: true});
  await drain();
  assert.equal((await h.runtime.snapshot()).phase, 'ended');
});

test('consent and quota overlap and both guard the microphone', async () => {
  const consent = deferred<Event>();
  let opened = false;
  const h = harness({consent: () => consent.promise, begin: async () => {opened = true;}});
  const start = h.start();
  await drain();
  assert.deepEqual(h.requests, ['/api/memory-consent', '/api/quota']);
  assert.equal(opened, false);
  consent.resolve({required:true});
  await start;
  assert.equal(opened, false);
  assert.equal(h.requests.includes('/api/live/manual'), false);
});

test('an exhausted weekly allowance stops before opening the microphone', async () => {
  let opened = false;
  const h = harness({begin: async () => {opened = true;}, quota: async () => ({voice:{
    call_limit_seconds:300, active_call:false,
    day:{limit_seconds:600,used_seconds:0}, week:{limit_seconds:900,used_seconds:900},
  }})});
  await h.start();
  assert.match((await h.runtime.snapshot()).message, /이번 주/);
  assert.equal(opened, false);
});

test('cancelling during ICE gathering never attaches a microphone or creates a session', async () => {
  const offer = deferred<string>();
  let attached = false;
  const h = harness({offer: () => offer.promise, attach: async () => {attached = true;}});
  const starting = h.start();
  await drain();
  await h.runtime.stop();
  offer.resolve('v=0 offer');
  await starting; await drain();
  assert.equal(attached, false);
  assert.equal(h.requests.includes('/api/live/manual'), false);
  assert.equal(h.closed(), 1);
});

test('only the spoken onboarding opening uses the call id for its history batch', async () => {
  const h = harness({create:async () => ({...expectedSettings, sdp:'v=0 mock', memory:true, onboardingOpening:true, protocol:'realtime-manual-v1', openingInstructions:'첫인사를 해'})});
  await h.start();
  const callId = h.pending()?.id;
  h.event(sessionCreated);await drain();
  h.event({type:'response.created', response:{id:'r0',metadata:{here_turn:'0'}}});
  h.event({type:'output_audio_buffer.started', response_id:'r0'});
  h.event({type:'response.output_audio_transcript.done', response_id:'r0', item_id:'item0', transcript:'기대되는 약속이 있어?'});
  h.event({type:'response.done', response:{id:'r0',status:'completed'}});
  h.event({type:'output_audio_buffer.stopped',response_id:'r0'});
  await drain();
  assert.equal(h.batches[0]?.id, callId);
  assert.equal(h.batches[0]?.messages[0]?.role, 'assistant');
  assert.equal(h.batches[0]?.messages[0]?.content, '기대되는 약속이 있어?');
  await h.runtime.stop();
});

test('home prepares one local offer without a mic or API calls, handed off before blur', async () => {
  let offers = 0, microphones = 0;
  const pending = deferred<string>();
  const h = harness({
    offer: () => { offers++; return pending.promise; },
    attach: async () => { microphones++; },
  });
  const blur = h.runtime.prepare('user');
  await drain();
  assert.equal(offers, 1);
  assert.equal(microphones, 0);
  assert.deepEqual(h.requests, []);
  const starting = h.start();
  blur?.();
  pending.resolve('v=0 warm');
  await starting;
  assert.equal(h.closed(), 0);
  assert.equal(offers, 1);
  assert.equal(microphones, 1);
  assert.deepEqual(h.requests, ['/api/memory-consent', '/api/quota', '/api/live/manual']);
  h.event(sessionCreated);await drain();
  assert.equal((await h.runtime.snapshot()).phase, 'thinking');
  assert.equal(h.sent.filter(event => event.type === 'response.create').length, 1);
  await h.runtime.stop();
  assert.equal(h.closed(), 1);
});

test('unused offers close on blur, expiry, reset or account switch', async () => {
  for (const reason of ['blur','expiry','reset','switch']) {
    let offers = 0;
    const h = harness({offer: async () => { offers++; return 'v=0 local'; }});
    const blur = h.runtime.prepare(reason === 'switch' ? 'another' : 'user');
    if (reason === 'blur') blur?.();
    if (reason === 'expiry') await h.clock.advance(60_000);
    if (reason === 'reset') await h.runtime.reset();
    await h.start();
    blur?.();
    assert.equal(h.closed(), 1, reason);
    assert.equal(offers, 2, reason);
    await h.runtime.stop();
  }
});

test('a failed warm offer falls back locally and creates one session', async () => {
  const pending = deferred<string>();
  let offers = 0;
  const h = harness({offer: () => ++offers === 1 ? pending.promise : Promise.resolve('v=0 cold')});
  h.runtime.prepare('user');
  const starting = h.start();
  pending.reject(Error('stale offer'));
  await starting;
  assert.equal(h.closed(), 1);
  assert.equal(offers, 2);
  assert.equal(h.requests.filter(path=>path === '/api/live/manual').length, 1);
  await h.runtime.stop();
});


test('session defaults keep the mic and greeting waiting for a confirmed manual update', async () => {
  const h = harness();
  await h.start();
  h.event({type:'session.created', session:{audio:{input:{turn_detection:{create_response:true, interrupt_response:true}}}}});
  await drain();
  assert.equal(h.sent.length, 0);
  assert.deepEqual(h.muted, []);
  assert.equal((await h.runtime.snapshot()).phase, 'preparing');
  h.event({...sessionCreated, type:'session.updated'});
  await drain();
  assert.deepEqual(h.sent.map(e => e.type), ['response.create']);
  assert.deepEqual(h.muted, [false]);
  await h.runtime.stop();
});

test('prepares server facts before requesting one spoken answer', async () => {
  const context = deferred<Event>();
  const h = harness({context: () => context.promise});
  await h.start();
  h.event(sessionCreated);await drain();
  h.event({type:'response.created', response:{id:'r0',metadata:{here_turn:'0'}}});
  h.event({type:'response.done', response:{id:'r0',status:'completed'}});
  h.event({type:'output_audio_buffer.stopped',response_id:'r0'});
  h.event({type:'input_audio_buffer.speech_started',item_id:'user1'});
  h.event({type:'conversation.item.input_audio_transcription.completed',item_id:'user1',transcript:'이번 주에 어디 갈까?'});
  assert.equal(h.sent.filter(e => e.type === 'response.create').length, 1);
  context.resolve({context:{chat_summary:'여행 계획'}});
  await drain();
  assert.equal(h.requests.filter(p => p === '/api/live/context').length, 1);
  assert.equal(h.requests.includes('/api/live/delegate'), false);
  assert.equal(h.sent.filter(e => e.type === 'response.create').length, 2);
  await h.runtime.stop();
});

test('a late digest from superseded settings cannot unmute or start a greeting', async () => {
  const pending = deferred<string>();
  const h = harness({sha256: () => pending.promise});
  await h.start();
  h.event(sessionCreated);
  h.event({type:'session.updated', session:{...sessionCreated.session, audio:{...sessionCreated.session.audio, output:{voice:'alloy'}}}});
  pending.resolve(expectedSettings.instructionsSha256);
  await drain();
  assert.equal(h.sent.length, 0);
  assert.deepEqual(h.muted, []);
  await h.clock.advance(25000);
  assert.ok(h.closed() > 0);
});

test('valid VAD and voice with wrong persona keep the microphone disabled', async () => {
  const h = harness();
  await h.start();
  h.event({type:'session.updated', session:{...sessionCreated.session, instructions:'다른 성격'}});
  await drain();
  assert.deepEqual(h.muted, []);
  assert.equal(h.sent.length, 0);
  h.event({...sessionCreated, type:'session.updated'});
  await drain();
  assert.deepEqual(h.muted, [false]);
  assert.equal(h.sent.filter(e => e.type === 'response.create').length, 1);
  await h.runtime.stop();
});

test('the manual voice call keeps a pending correction through short and ordinary turns until upload', async () => {
  const correction = '앞으로는 먼저 방법을 제안해 줘.';
  const interrupted = '이제 평소에도 조언은 내가 부탁할 때만 해 줘.';
  const delayed = deferred<Event>();
  const requests: {id: string; at: number; content: string}[][] = [];
  const h = harness({
    create: async () => ({...expectedSettings, sdp:'v=0 mock', memory:true, protocol:'realtime-manual-v1', openingInstructions:'안녕'}),
    context: async body => {
      const pending = body.pendingPreferenceTurns as typeof requests[number];
      requests.push(pending);
      const correctionTurn = pending.find(turn => turn.content === correction);
      const latest = (body.messages as {content:string}[]).at(-1)?.content;
      if (latest === interrupted) return delayed.promise;
      return {
        context: {
          ...(latest !== '안녕' && {learned_preferences:{support:correctionTurn ? 'advice_welcome' : 'listen_first'}}),
          chat_summary:'이번 긴 답변만을 위한 자료',
        },
        search:{result:'이번 긴 답변만을 위한 검색'},
        pendingPreferenceIds: correctionTurn ? [correctionTurn.id] : [],
      };
    },
  });

  function played(turn: number) {
    const id = 'r' + turn;
    h.event({type:'response.created', response:{id, metadata:{here_turn:String(turn)}}});
    h.event({type:'response.done', response:{id, status:'completed'}});
    h.event({type:'output_audio_buffer.stopped', response_id:id});
  }
  function speak(turn: number, transcript: string) {
    const item_id = 'u' + turn;
    h.event({type:'input_audio_buffer.speech_started', item_id});
    h.event({type:'conversation.item.input_audio_transcription.completed', item_id, transcript});
  }
  async function utter(turn: number, transcript: string) {
    speak(turn, transcript);
    await drain();
    const creates = h.sent.filter(e => e.type === 'response.create');
    const response = creates.at(-1)?.response as {metadata: {here_turn:string}; input: {role?:string;content?:{text:string}[]}[]};
    assert.equal(response.metadata.here_turn, String(turn));
    played(turn);
    const line = response.input.find(item => item.role === 'developer')?.content?.[0].text;
    return line && JSON.parse(line.slice(line.indexOf('\n') + 1));
  }
  await h.start();
  h.event(sessionCreated); await drain(); played(0);
  assert.equal((await utter(1, correction)).context.learned_preferences.support, 'advice_welcome');
  const source = h.batches[0].messages[0];
  const expected = {id:source.id, at:source.at, content:correction};
  assert.deepEqual(requests[0], [expected]);
  assert.match(source.id, /-8e21-/);
  assert.deepEqual(await utter(2, '응'), {context:{learned_preferences:{support:'advice_welcome'}}});
  assert.equal(requests.length, 1);

  // The DB still has its old value; the same source ID is sent again until saved.
  assert.equal((await utter(3, '친구에게 뭐라고 말할까?')).context.learned_preferences.support, 'advice_welcome');
  assert.deepEqual(requests[1].find(turn => turn.id === source.id), expected);
  await h.clock.advance(1000);
  assert.ok(h.requests.includes('/api/conversations'));
  assert.equal(h.batches.length, 0);

  // Now another device's newer server value may win.
  assert.equal((await utter(4, '이번 약속은 어떻게 할까?')).context.learned_preferences.support, 'listen_first');
  assert.equal(requests[2].some(turn => turn.id === source.id), false);
  assert.deepEqual(await utter(5, '어'), {context:{learned_preferences:{support:'listen_first'}}});
  assert.equal(requests.length, 3);
  assert.equal((await utter(6, '안녕')).context.learned_preferences, undefined);
  assert.deepEqual(await utter(7, '응'), {context:{learned_preferences:{}}});
  assert.equal(requests.length, 4);

  await utter(8, '내일 약속이 고민이야');
  speak(9, interrupted);
  assert.deepEqual(await utter(10, '응'), {context:{learned_preferences:{}}});
  delayed.resolve({context:{learned_preferences:{support:'listen_first'}}});
  await drain();
  assert.deepEqual(await utter(11, '어'), {context:{learned_preferences:{}}});
  assert.equal(requests.length, 6);
  await h.runtime.stop();
  await h.start();
  h.event(sessionCreated); await drain(); played(0);
  assert.equal(await utter(1, '어'), undefined);
  assert.equal(requests.length, 6);
  await h.runtime.stop();
});

test('manual calls use the server opening and fixed reminders from this session only', async () => {
  const voiceTurnPrompts = {reference:'trusted-reference',experience:'trusted-experience',preference:'trusted-choice',unknown:'trusted-default'};
  const h = harness({
    create: async () => ({...expectedSettings,sdp:'v=0 mock',memory:true,protocol:'realtime-manual-v1',openingInstructions:'first',voiceTurnPrompts}),
    context: async () => ({context:{asks_experience:true,voiceTurnPrompts:{experience:'untrusted'}}}),
  });
  await h.start();
  h.event(sessionCreated); await drain();
  h.event({type:'response.created', response:{id:'r0',metadata:{here_turn:'0'}}});
  h.event({type:'response.done',response:{id:'r0',status:'completed'}});
  h.event({type:'output_audio_buffer.stopped',response_id:'r0'});
  h.event({type:'input_audio_buffer.speech_started',item_id:'u1'});
  h.event({type:'conversation.item.input_audio_transcription.completed',item_id:'u1',transcript:'너도 해 봤어?'});
  await drain();
  const replies = h.sent.filter(e => e.type === 'response.create');
  assert.equal(replies.length,2);
  assert.match(JSON.stringify(replies[0]), /first/);
  const {input} = replies[1].response as {input:Event[]};
  assert.match(JSON.stringify(input[0]), /trusted-reference/);
  assert.deepEqual(input.at(-1),{type:'message',role:'developer',content:[{type:'input_text',text:'trusted-experience'}]});
  await h.runtime.stop();
});
