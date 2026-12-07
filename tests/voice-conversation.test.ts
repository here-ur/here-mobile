import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Conversation, utf8Chunks } from '../src/features/voice/core/conversation.ts';
import { FakeClock, drain } from './helpers.ts';
import type { Event } from '../src/features/voice/core/types.ts';
function harness(memory=false){const clock=new FakeClock(),sent:Event[]=[],saved:string[]=[],errors:string[]=[],gates:boolean[]=[];let id=0;const conversation=new Conversation({clock,uuid:()=>String(++id),memory,context:async()=>({facts:[]}),delegate:async()=> 'reply',send:event=>{sent.push(event);return true;},gate:value=>gates.push(value),quiet:async()=>{},caption:()=>{},saveUser:text=>saved.push(text),fail:text=>errors.push(text)});return{clock,sent,saved,errors,gates,conversation};}
const delta=(id:string,text:string,start:number)=>({type:'session.input_transcript.delta',event_id:id,delta:text,start_ms:start,end_ms:start+20});
test('reorders timestamped deltas, ignores duplicate ids, persists final user text once',()=>{const h=harness(true);h.conversation.accept(delta('b','반가워',20));h.conversation.accept(delta('a','안녕 ',0));h.conversation.accept(delta('b','반가워',20));assert.deepEqual(h.conversation.contextMessages(),[{role:'user',content:'안녕 반가워'}]);h.conversation.close();h.conversation.close();assert.deepEqual(h.saved,['안녕 반가워']);});
test('late context ack after stop cannot open the output gate or deliver a reply',async()=>{const h=harness(true);h.conversation.accept(delta('a','오늘 피곤해',0));await h.clock.advance(400);const thinking=h.sent.find(e=>e.type==='session.thinking.append');assert.ok(thinking);h.conversation.close();h.conversation.accept({type:'session.thinking.appended',client_event_id:thinking.event_id});await drain();assert.equal(h.gates.includes(false),false);assert.deepEqual(h.errors,[]);});
test('a newer user revision invalidates the earlier pending context acknowledgement',async()=>{const h=harness(true);h.conversation.accept(delta('a','오늘',0));await h.clock.advance(400);const old=h.sent.find(e=>e.type==='session.thinking.append')!;h.conversation.accept(delta('b',' 피곤해',30));h.conversation.accept({type:'session.thinking.appended',client_event_id:old.event_id});await drain();assert.equal(h.gates.includes(false),false);h.conversation.close();});
test('context chunks preserve Korean and emoji within data-channel UTF-8 budget',()=>{const text='안녕하세요🙂'.repeat(100);const chunks=utf8Chunks(text);assert.equal(chunks.join(''),text);assert.ok(chunks.every(c=>new TextEncoder().encode(c).length<=440));});
test('superseded delegation result is discarded even when provider ignores abort',async()=>{
  const clock=new FakeClock(),sent:Event[]=[];let resolve!:(reply:string)=>void;let requests=0;
  const conversation=new Conversation({clock,uuid:()=> 'id',memory:false,context:async()=>({}),delegate:async()=>{requests++;return new Promise<string>(r=>{resolve=r;});},send:e=>{sent.push(e);return true;},gate:()=>{},quiet:async()=>{},caption:()=>{},saveUser:()=>{},fail:()=>{}});
  conversation.accept(delta('input','오늘 어땠어',0));conversation.accept({type:'session.delegation.created',delegation:{id:'old',target:'client'}});
  await clock.advance(400);assert.equal(requests,1);
  conversation.accept({type:'session.delegation.created',delegation:{id:'new',target:'client'}});resolve('outdated reply');await drain();
  assert.equal(sent.some(e=>e.type==='session.commentary.append'),false);conversation.close();
});
