import { speechText } from './speech.ts';
import { checkAbort, type Clock, type Event, type Message } from './types.ts';

type Fragment = {delta: string; start: number; order: number};
type Segment = {role: Message['role']; fragments: Fragment[]};
type Options = {
  clock: Clock; memory: boolean;
  delegate(messages: Message[], signal: AbortSignal): Promise<string>;
  send(event: Event): boolean;
  gate(closed: boolean): void;
  quiet(signal: AbortSignal): Promise<void>;
  caption(role: Message['role'], text: string): void;
  saveUser(text: string): void;
  saveOpening?(text: string): void;
  fail(message: string): void;
};

export function utf8Chunks(text: string, limit = 440): string[] {
  const encoder = new TextEncoder(); const chunks: string[] = []; let part = '', size = 0;
  for (const scalar of text) {
    const bytes = encoder.encode(scalar).length;
    if (size + bytes > limit) { chunks.push(part); part = ''; size = 0; }
    part += scalar; size += bytes;
  }
  if (part) chunks.push(part); return chunks;
}

// Live emits partial transcripts, sometimes more than 400 ms apart inside one word.
const turnDelay = 1200;
const delegatedDelay = 650;
const acknowledgment = /^(?:응|어|네|예|웅|엉|음|아|아니)[.!?,~…\s]*$/u;

/** One server reply per stable user revision, independent of provider notices. */
export class Conversation {
  private o: Options;
  private revision = 0; private order = 0; private closed = false;
  private seen = new Set<string>(); private delegationIds = new Set<string>();
  private pending = new Map<Message['role'], Segment>();
  private history: {role: Message['role']; content: string; start: number}[] = [];
  private settleTimers = new Map<string, () => void>();
  private debounce?: () => void; private work?: AbortController; private delegation?: string;
  private dispatched = -1;
  private lastInput = 0;
  private gated = false;
  private noiseOnly = false;
  constructor(options: Options) { this.o = options; }
  private raw(segment: Segment) { return [...segment.fragments].sort((a,b) => a.start-b.start || a.order-b.order).map(f => f.delta).join(''); }
  private text(segment: Segment) { return speechText(this.raw(segment)); }
  contextMessages(): Message[] {
    const entries = [...this.history, ...[...this.pending.values()].map(s => ({role: s.role, content: this.text(s), start: Math.min(...s.fragments.map(f => f.start))}))].filter(e => e.content.trim()).sort((a,b) => a.start-b.start);
    const last = entries.findLastIndex(e => e.role === 'user');
    return entries.slice(0, last + 1).slice(-16).map(e => ({role: e.role, content: e.content.trim().slice(-1600)}));
  }
  accept(event: Event) {
    if (this.closed) return;
    if (typeof event.event_id === 'string') {
      if (this.seen.has(event.event_id)) return;
      this.seen.add(event.event_id);
      if (this.seen.size > 2048) this.seen.delete(this.seen.values().next().value!);
    }
    if (event.type === 'session.delegation.created') {
      const d = event.delegation as {id?: string; target?: string} | undefined;
      if (d?.target !== 'client' || typeof d.id !== 'string' || !/^[\w-]{1,200}$/.test(d.id) || this.delegationIds.has(d.id)) return;
      this.delegationIds.add(d.id); if (this.delegationIds.size > 2048) this.delegationIds.delete(this.delegationIds.values().next().value!);
      // A notice can arrive before speech, during lookup, or after delivery.
      // Attach it to the current turn without restarting the server request.
      if (this.noiseOnly && !this.gated) return;
      if (this.gated || !this.contextMessages().length) this.delegation = d.id;
      // Only a notice after input can shorten this revision's debounce.
      if (this.gated && this.dispatched !== this.revision) {
        this.schedule(Math.max(0, delegatedDelay - (this.o.clock.now() - this.lastInput)));
      }
      return;
    }
    const role = event.type === 'session.input_transcript.delta' ? 'user' : event.type === 'session.output_transcript.delta' ? 'assistant' : null;
    if (!role || typeof event.delta !== 'string' || !event.delta || event.delta.length > 8000
      || typeof event.start_ms !== 'number' || typeof event.end_ms !== 'number'
      || !Number.isFinite(event.start_ms) || !Number.isFinite(event.end_ms) || event.start_ms < 0 || event.end_ms < event.start_ms) return;
    if (role === 'assistant' && this.gated) return;
    // Keep two short answers separate even when the next one arrives before
    // the 2.5 s save timer. Don't split a longer utterance on assistant overlap.
    const user = this.pending.get('user');
    if (role === 'user' && user && this.pending.has('assistant') &&
        acknowledgment.test(this.text(user).trim()) && speechText(event.delta).trim() &&
        event.start_ms > Math.max(...user.fragments.map(f => f.start))) this.settle('user');
    const prior = this.pending.get(role);
    if (prior && this.raw(prior).length + event.delta.length > 7000) this.settle(role);
    const segment = this.pending.get(role) ?? {role, fragments: []};
    const before = this.text(segment).trim();
    segment.fragments.push({delta: event.delta, start: event.start_ms, order: this.order++});
    this.pending.set(role, segment);
    const text = this.text(segment);
    const changed = text.trim() !== before && !!text.trim();
    // Buffer split annotations, but never let more noise extend an existing speech turn.
    if (changed || !this.settleTimers.has(role)) {
      this.settleTimers.get(role)?.();
      this.settleTimers.set(role, this.o.clock.after(2500, () => this.settle(role)));
    }
    if (role === 'user' && !text.trim()) this.noiseOnly = true;
    if (!changed) return;
    if (role === 'user') {
      this.noiseOnly = false;
      this.settle('assistant');
      // Live already has the preceding question. Muting while we retrieve memory
      // can swallow the entire response to a one-syllable acknowledgment.
      if (!this.gated && !this.delegation && acknowledgment.test(text.trim())) {
        this.o.caption(role, text);
        return;
      }
      this.revision++; this.work?.abort(); this.closeGate();
      this.lastInput = this.o.clock.now();
      this.schedule(turnDelay);
    }
    this.o.caption(role, text);
  }
  private closeGate() {
    if (this.gated) return;
    this.gated = true;
    this.o.gate(true);
  }
  private settle(role: Message['role']) {
    this.settleTimers.get(role)?.(); this.settleTimers.delete(role);
    const segment = this.pending.get(role); if (!segment) return;
    this.pending.delete(role); const text = this.text(segment).trim(); if (!text) return;
    if (this.o.memory && !this.history.length && role === 'assistant') this.o.saveOpening?.(text);
    this.history.push({role, content: text, start: Math.min(...segment.fragments.map(f => f.start))});
    if (this.history.length > 24) this.history.shift();
    if (role === 'user' && this.o.memory) this.o.saveUser(text);
  }
  private schedule(delay: number) {
    this.debounce?.(); this.debounce = this.o.clock.after(delay, () => { void this.run(); });
  }
  private async run() {
    const input = this.contextMessages(); if (this.closed || !input.length || !this.gated) return;
    const revision = this.revision;
    if (this.dispatched === revision) return;
    this.dispatched = revision;
    const controller = new AbortController();
    this.work = controller;
    const {signal} = controller;
    try {
      // /live/delegate already performs the required server-side context lookup.
      // Never insert control text while Live is still transcribing the speaker.
      const reply = (await this.o.delegate(input, signal)).trim();
      checkAbort(signal);
      if (!reply) throw new Error('답변을 받지 못했어요.');
      await this.o.quiet(signal);
      checkAbort(signal);
      if (this.closed || revision !== this.revision) return;
      const id = this.delegation ?? null;
      this.delegation = undefined;
      for (const content of utf8Chunks(reply)) {
        if (!this.o.send({type: 'session.commentary.append', delegation_id: id, content})) {
          throw new Error('답변을 전달하지 못했어요.');
        }
      }
      // A quick follow-up belongs to the next turn even before the save timer fires.
      this.settle('user');
      this.gated = false;
      this.o.gate(false);
    } catch (error) {
      if (!signal.aborted && !this.closed && revision === this.revision) this.o.fail(error instanceof Error ? error.message : '답변을 준비하지 못했어요.');
    } finally {
      if (this.work === controller) this.work = undefined;
    }
  }
  close() {
    if (this.closed) return; this.closed = true; this.revision++; this.debounce?.(); this.work?.abort();
    this.settle('user'); this.settle('assistant');
  }
}
