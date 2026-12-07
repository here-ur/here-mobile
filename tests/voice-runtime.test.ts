import { test } from 'node:test';
import assert from 'node:assert/strict';
import { VoiceRuntime } from '../src/features/voice/core/runtime.ts';
import { checkAbort, HttpFailure, type Api,  type Event, type PendingCall, type VoiceStore, type Batch } from '../src/features/voice/core/types.ts';

import {FakeClock, drain} from './helpers.ts';
function deferred<T>() { let resolve!:(value:T)=>void;let reject!:(error:Error)=>void;const promise=new Promise<T>((yes,no)=>{resolve=yes;reject=no;});return{promise,resolve,reject}; }
function harness(options: {begin?: (signal:AbortSignal)=>Promise<void>;create?:()=>Promise<Event>;status?:()=>Promise<Event>;pendingWrite?:()=>Promise<void>}={}) {
  const clock=new FakeClock(), requests:string[]=[], batches:Batch[]=[];let pending:PendingCall|null=null;let closed=0,finished=0;
  let handler!:(event:Event)=>void;let id=0;let reserved=false;let known=true;
  const store:VoiceStore={pending:async()=>pending,setPending:async p=>{pending=p;await options.pendingWrite?.();},clearPending:async id=>{if(pending?.id===id)pending=null;},append:async b=>{batches.push(b);},first:async()=>batches[0]??null,acknowledge:async id=>{if(batches[0]?.id===id)batches.shift();}};
  const api:Api=async(_credentials,path)=>{requests.push(path);if(path==='/api/memory-consent')return{required:false};if(path==='/api/quota')return{voice:{active_call:reserved,call_limit_seconds:60}};if(path==='/api/live')return options.create?.()??{sdp:'v=0 mock',memory:false};if(path.startsWith('/api/live/status')){if(options.status)return options.status();if(!known)throw new HttpFailure('missing',404);return{closed:false};}if(path==='/api/conversations')return{saved:true};return{};};
  const runtime=new VoiceRuntime({clock,uuid:()=>`id-${++id}`,api,store:async()=>store,host:{begin:options.begin??(async()=>{}),beginCleanup:async()=>{},finish:async()=>{finished++;},armDeadline:()=>{},onStop:()=>()=>{}},transport:handlers=>{handler=handlers.event;return{prepare:async()=> 'v=0 offer',answer:async()=>{},send:()=>true,mute:()=>{},gate:()=>{},levels:async()=>({input:0,output:0}),close:()=>{closed++;}};}});
  return{runtime,clock,requests,start:()=>runtime.start('https://test.invalid','token','user',Date.now()/1000+3600),event:(e:Event)=>handler(e),pending:()=>pending,closed:()=>closed,finished:()=>finished,reserve:(value:boolean)=>{reserved=value;},known:(value:boolean)=>{known=value;}};
}
test('cancel while permission is pending never creates a call',async()=>{const gate=deferred<void>();const h=harness({begin:async signal=>{await gate.promise;checkAbort(signal);}});const starting=h.start();await drain();await h.runtime.stop();gate.resolve();await starting;await drain();assert.equal(h.requests.includes('/api/live'),false);assert.equal((await h.runtime.snapshot()).phase,'ended');});
test('cancel during durable pending write clears a call that was never issued',async()=>{const gate=deferred<void>();const h=harness({pendingWrite:()=>gate.promise});const starting=h.start();await drain();await h.runtime.stop();gate.resolve();await starting;await drain();assert.equal(h.requests.includes('/api/live'),false);assert.equal(h.pending(),null);assert.equal((await h.runtime.snapshot()).phase,'ended');});
test('stop during create releases hardware immediately, fences restart until server release',async()=>{const create=deferred<Event>();const h=harness({create:()=>create.promise});const starting=h.start();await drain();await h.runtime.stop();assert.equal(h.closed(),1);assert.ok(h.pending());await assert.rejects(h.start(),/정리/);h.reserve(true);create.resolve({sdp:'v=0 mock'});await starting;await drain();assert.equal((await h.runtime.snapshot()).phase,'ending');h.reserve(false);await h.clock.advance(1000);assert.equal((await h.runtime.snapshot()).phase,'ended');assert.equal(h.pending(),null);h.event({type:'session.started'});assert.equal((await h.runtime.snapshot()).phase,'ended');});
test('lost create response plus missing ledger cannot be cleared by empty quota',async()=>{const h=harness({create:async()=>{throw new Error('network lost');}});h.known(false);await h.start();await drain();await h.clock.advance(1000);assert.equal(h.pending()?.uncertain,true);assert.equal((await h.runtime.snapshot()).phase,'ending');});
test('local monotonic deadline closes media without waiting for server',async()=>{const h=harness();await h.start();h.event({type:'session.started'});await drain();await h.clock.advance(60_001);assert.equal(h.closed(),1);await drain();assert.equal((await h.runtime.snapshot()).phase,'ended');});

test('hangup closes media and releases the call even with a status check in flight', async () => {
  const status = deferred<Event>();
  const h = harness({status: () => status.promise});
  await h.start();
  h.event({type: 'session.started'});
  const stopped = h.runtime.stop();
  assert.equal(h.closed(), 1);
  await stopped;
  assert.ok(h.requests.includes('/api/live/close'));
  assert.equal(h.pending(), null);
  status.resolve({started: true});
  await drain();
  assert.equal((await h.runtime.snapshot()).phase, 'ended');
});
