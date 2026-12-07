import { test } from 'node:test';
import assert from 'node:assert/strict';
import { PulseClock } from '../src/features/voice/core/clock.ts';
test('native and foreground pulses execute due work once without catch-up storms',()=>{const clock=new PulseClock();let now=0,hits=0;clock.now=()=>now;const cancel=clock.every(100,()=>{hits++;});now=100;clock.pulse();clock.pulse();assert.equal(hits,1);now=10_000;clock.pulse();clock.pulse();assert.equal(hits,2);cancel();});
test('aborted scheduled sleep cannot resume on a later native pulse',async()=>{const clock=new PulseClock();let now=0;clock.now=()=>now;const abort=new AbortController();const sleep=clock.sleep(100,abort.signal);abort.abort();now=200;clock.pulse();await assert.rejects(sleep,{name:'AbortError'});});
