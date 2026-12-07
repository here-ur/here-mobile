import { abortError, checkAbort, type Clock, type Event, type Message } from './types.ts';

type Fragment = {delta: string; start: number; order: number};
type Segment = {role: Message['role']; fragments: Fragment[]};
type Options = {
  clock: Clock; uuid(): string; memory: boolean;
  context(messages: Message[], signal: AbortSignal): Promise<unknown>;
  delegate(messages: Message[], signal: AbortSignal): Promise<string>;
  send(event: Event): boolean;
  gate(closed: boolean): void;
  quiet(signal: AbortSignal): Promise<void>;
  caption(role: Message['role'], text: string): void;
  saveUser(text: string): void;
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

/** Platform-independent turn ordering, invalidation, context acknowledgments and captions. */
export class Conversation {
  private o: Options;
  private revision = 0; private order = 0; private closed = false;
  private seen = new Set<string>(); private delegationIds = new Set<string>(); private requests = new Set<string>();
  private pending = new Map<Message['role'], Segment>();
  private history: {role: Message['role']; content: string; start: number}[] = [];
  private settleTimers = new Map<string, () => void>();
  private debounce?: () => void; private work?: AbortController; private delegation?: string;
  private acknowledgments = new Map<string, () => void>();
  private gated = false;
  constructor(options: Options) { this.o = options; }
  private text(segment: Segment) { return [...segment.fragments].sort((a,b) => a.start-b.start || a.order-b.order).map(f => f.delta).join(''); }
  contextMessages(): Message[] {
    const entries = [...this.history, ...[...this.pending.values()].map(s => ({role: s.role, content: this.text(s), start: Math.min(...s.fragments.map(f => f.start))}))].sort((a,b) => a.start-b.start);
    const last = entries.findLastIndex(e => e.role === 'user');
    return entries.slice(0, last + 1).slice(-16).map(e => ({role: e.role, content: e.content.slice(-1600)}));
  }
  accept(event: Event) {
    if (this.closed) return;
    if (typeof event.event_id === 'string') {
      if (this.seen.has(event.event_id)) return;
      this.seen.add(event.event_id);
      if (this.seen.size > 2048) this.seen.delete(this.seen.values().next().value!);
    }
    if (event.type === 'session.thinking.appended' && typeof event.client_event_id === 'string') { this.acknowledgments.get(event.client_event_id)?.(); return; }
    if (event.type === 'session.delegation.created') {
      const d = event.delegation as {id?: string; target?: string} | undefined;
      if (d?.target !== 'client' || typeof d.id !== 'string' || !/^[\w-]{1,200}$/.test(d.id) || this.delegationIds.has(d.id)) return;
      this.delegationIds.add(d.id); if (this.delegationIds.size > 2048) this.delegationIds.delete(this.delegationIds.values().next().value!);
      this.work?.abort(); this.delegation = d.id;
      if (this.contextMessages().length) this.closeGate();
      this.schedule(); return;
    }
    const role = event.type === 'session.input_transcript.delta' ? 'user' : event.type === 'session.output_transcript.delta' ? 'assistant' : null;
    if (!role || typeof event.delta !== 'string' || !event.delta || event.delta.length > 8000
      || typeof event.start_ms !== 'number' || typeof event.end_ms !== 'number'
      || !Number.isFinite(event.start_ms) || !Number.isFinite(event.end_ms) || event.start_ms < 0 || event.end_ms < event.start_ms) return;
    if (role === 'assistant' && this.gated) return;
    if (role === 'user') {
      this.settle('assistant'); this.revision++; this.work?.abort(); this.closeGate();
      this.o.send({type: 'session.instructions.append', delegation_id: null, content: '사용자 맥락을 조회하는 동안 말하지 말고 기다리세요.'});
    }
    if (this.pending.has(role) && this.text(this.pending.get(role)!).length + event.delta.length > 7000) this.settle(role);
    const segment = this.pending.get(role) ?? {role, fragments: []};
    segment.fragments.push({delta: event.delta, start: event.start_ms, order: this.order++});
    this.pending.set(role, segment); this.o.caption(role, this.text(segment));
    this.settleTimers.get(role)?.(); this.settleTimers.set(role, this.o.clock.after(2500, () => this.settle(role)));
    if (role === 'user') this.schedule();
  }
  private closeGate() { this.gated = true; this.o.gate(true); }
  private settle(role: Message['role']) {
    this.settleTimers.get(role)?.(); this.settleTimers.delete(role);
    const segment = this.pending.get(role); if (!segment) return;
    this.pending.delete(role); const text = this.text(segment).trim(); if (!text) return;
    this.history.push({role, content: text, start: Math.min(...segment.fragments.map(f => f.start))});
    if (this.history.length > 24) this.history.shift();
    if (role === 'user' && this.o.memory) this.o.saveUser(text);
  }
  private schedule() {
    this.debounce?.(); this.debounce = this.o.clock.after(400, () => { void this.run(); });
  }
  private async run() {
    const input = this.contextMessages(); if (this.closed || !input.length || !this.gated) return;
    this.work?.abort(); const controller = new AbortController(); this.work = controller;
    const signal = controller.signal, revision = this.revision, delegation = this.delegation;
    try {
      if (this.o.memory) {
        const context = await this.o.context(input, signal); checkAbort(signal);
        if (!context) throw new Error('대화 맥락을 확인하지 못했어요.');
        for (const chunk of utf8Chunks(JSON.stringify({backend_context: context}))) await this.appendContext(chunk, signal);
      }
      checkAbort(signal);
      let reply: string | undefined;
      if (delegation) {
        const key = `${delegation}:${revision}`;
        if (this.requests.has(key)) throw new Error('답변 요청 결과를 확인하지 못했어요. 다시 연결해 주세요.');
        this.requests.add(key); reply = await this.o.delegate(input, signal); checkAbort(signal);
        if (!reply) throw new Error('답변을 받지 못했어요.');
      }
      await this.o.quiet(signal); checkAbort(signal);
      if (this.closed || revision !== this.revision) return;
      if (this.delegation === delegation) this.delegation = undefined;
      this.gated = false; this.o.gate(false);
      if (!this.o.send({type: 'session.instructions.append', delegation_id: null, content: '지금 전달된 최신 사용자 맥락을 바탕으로 마지막 사용자 발언에 답하세요.'})) throw new Error('음성 연결이 끊겼어요.');
      if (reply && delegation && !this.o.send({type: 'session.commentary.append', delegation_id: delegation, content: reply})) throw new Error('답변을 전달하지 못했어요.');
    } catch (error) {
      if (!signal.aborted && !this.closed && revision === this.revision) this.o.fail(error instanceof Error ? error.message : '답변을 준비하지 못했어요.');
    }
  }
  private appendContext(content: string, signal: AbortSignal) {
    checkAbort(signal);
    return new Promise<void>((resolve, reject) => {
      const id = this.o.uuid();
      const done = (error?: Error) => { cancel(); this.acknowledgments.delete(id); signal.removeEventListener('abort', abort); if (error) reject(error); else resolve(); };
      const abort = () => done(abortError());
      const cancel = this.o.clock.after(8000, () => done(new Error('대화 맥락 전달이 지연됐어요.')));
      this.acknowledgments.set(id, () => done()); signal.addEventListener('abort', abort, {once: true});
      if (!this.o.send({type: 'session.thinking.append', delegation_id: null, content, event_id: id})) done(new Error('음성 연결이 끊겼어요.'));
    });
  }
  close() {
    if (this.closed) return; this.closed = true; this.revision++; this.debounce?.(); this.work?.abort();
    this.settle('user'); this.settle('assistant'); this.acknowledgments.clear();
  }
}
