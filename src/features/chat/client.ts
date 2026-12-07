export type ChatMessage = {id: string; role: 'user' | 'assistant'; content: string; at: number};
export type ChatBatch = {id: string; messages: ChatMessage[]};
export type Cursor = {at: string; id: string};
export type PendingTurn = {batchId: string; userMessageId: string; assistantMessageId: string; userAt: number; assistantAt: number};
export type ChatDocument = {messages: ChatMessage[]; outbox: ChatBatch[]; pending: PendingTurn | null};
export type ChatState = ChatDocument & {loading: boolean; sending: boolean; syncing: boolean; error: string; warning: string; cursor: Cursor | null; ready: boolean};
export const emptyChat: ChatState = {messages: [], outbox: [], pending: null, loading: false, sending: false, syncing: false, error: '', warning: '', cursor: null, ready: false};
export class ChatRequestError extends Error {
  status: number;
  constructor(message: string, status: number) { super(message); this.status = status; }
}
type Dependencies = {
  uuid(): string;
  store: {load(): Promise<ChatDocument | null>; save(value: ChatDocument): Promise<void>};
  request(path: string, body: unknown | undefined, signal: AbortSignal): Promise<Record<string, unknown>>;
};
export const mergeMessages = (a: ChatMessage[], b: ChatMessage[]) => [...new Map([...a, ...b].map(m => [m.id, m])).values()].sort((a, b) => a.at-b.at || a.id.localeCompare(b.id));
export function chatContext(messages: ChatMessage[]) {
  const result = messages.filter(m => m.content.length <= 8000).slice(-60);
  while (result.length > 1 && result.reduce((n, m) => n+m.content.length, 0) > 60000) result.shift();
  return result.map(({role, content}) => ({role, content}));
}
function readMessages(value: unknown): ChatMessage[] {
  if (!Array.isArray(value) || value.some(m => !m || typeof m.id !== 'string' || !['user', 'assistant'].includes(m.role) || typeof m.content !== 'string' || !Number.isFinite(m.at))) throw new Error('대화 기록 형식을 확인하지 못했어요.');
  return value;
}

/** One account, one serial generation. Only immutable history uploads are retried. */
export class ChatClient {
  private draft = '';
  getDraft() { return this.draft; }
  setDraft(value: string) { this.draft = value; }
  private state: ChatState = {...emptyChat};
  private listeners = new Set<(state: ChatState) => void>();
  private abort = new AbortController();
  private stopped = false;
  private writes: Promise<unknown> = Promise.resolve();
  private d: Dependencies;
  constructor(dependencies: Dependencies) { this.d = dependencies; }
  snapshot = () => this.state;
  subscribe = (listener: (state: ChatState) => void) => { this.listeners.add(listener); listener(this.state); return () => { this.listeners.delete(listener); }; };
  private emit(patch: Partial<ChatState>) { if (this.stopped) return; this.state = {...this.state, ...patch}; for (const listener of this.listeners) listener(this.state); }
  private save() {
    const value = {messages: this.state.messages, outbox: this.state.outbox, pending: this.state.pending};
    const result = this.writes.then(() => this.d.store.save(value)); this.writes = result.catch(() => {}); return result;
  }
  async load() {
    if (this.state.loading || this.stopped) return;
    this.emit({loading: true});
    try {
      const saved = await this.d.store.load(); if (this.stopped) return;
      if (saved) this.emit(saved);
      this.emit({ready: true, loading: false});
      await this.refresh();
    } catch { this.emit({loading: false, error: '기기의 대화 기록을 열지 못했어요. 다시 시도해 주세요.'}); }
  }
  async refresh(older = false) {
    if (!this.state.ready || this.state.loading || this.state.sending || this.stopped) return;
    this.emit({loading: true, error: ''});
    try {
      const cursor = older ? this.state.cursor : null;
      const query = cursor ? `?before=${encodeURIComponent(cursor.at)}&id=${encodeURIComponent(cursor.id)}` : '';
      const response = await this.d.request(`/api/conversations${query}`, undefined, this.abort.signal);
      if (this.stopped) return;
      const messages = mergeMessages(this.state.messages, readMessages(response.messages));
      const found = this.state.pending && messages.some(m => m.id === this.state.pending?.assistantMessageId);
      const next = response.cursor as Cursor | null;
      if (next && (typeof next.id !== 'string' || typeof next.at !== 'string')) throw new Error('기록 위치를 확인하지 못했어요.');
      this.emit({messages, pending: found ? null : this.state.pending, cursor: next ?? null});
      await this.save();
    } catch (e) { this.emit({error: e instanceof Error ? e.message : '기록을 불러오지 못했어요.'}); }
    finally { this.emit({loading: false}); }
    await this.flush();
  }
  async send(content: string) {
    content = content.trim();
    if (!content || content.length > 8000 || !this.state.ready || this.state.loading || this.state.sending || this.state.pending || this.stopped) return false;
    const turn = {batchId: this.d.uuid(), userMessageId: this.d.uuid(), assistantMessageId: this.d.uuid(), userAt: Date.now(), assistantAt: Date.now()+1};
    const user: ChatMessage = {id: turn.userMessageId, role: 'user', content, at: turn.userAt};
    const previous = this.state.messages;
    this.emit({messages: [...previous, user], pending: turn, sending: true, error: ''});
    try { await this.save(); }
    catch { this.emit({messages: previous, pending: null, sending: false, error: '메시지를 기기에 보관하지 못해 보내지 않았어요.'}); return false; }
    if (this.stopped) return false;
    let reply: Record<string, unknown>;
    try {
      reply = await this.d.request('/api/chat', {messages: chatContext(this.state.messages), history: turn}, this.abort.signal);
      if (this.stopped) return false;
      if (typeof reply.reply !== 'string' || !reply.reply.trim() || reply.reply.length > 8000 || typeof reply.crisis !== 'boolean' || typeof reply.suggest !== 'boolean') throw new Error('답변을 확인하지 못했어요.');
    } catch (e) {
      if (e instanceof ChatRequestError && e.status >= 400 && e.status < 500) {
        this.emit({messages: previous, pending: null, sending: false, error: e.message});
        try { await this.save(); } catch { this.emit({warning: '전송 상태를 저장하지 못했어요.'}); }
        return false;
      }
      this.emit({sending: false, error: '답변을 확인하지 못했어요. 기록을 새로고침해 확인해 주세요. 같은 메시지는 자동으로 다시 보내지 않아요.'});
      return true; // User text is already durably kept. Do not duplicate the draft.
    }
    const assistant: ChatMessage = {id: turn.assistantMessageId, role: 'assistant', content: String(reply.reply).trim(), at: typeof reply.assistantAt === 'number' && Number.isFinite(reply.assistantAt) ? reply.assistantAt : Math.max(Date.now(), turn.userAt+1)};
    this.emit({messages: mergeMessages(this.state.messages, [assistant]), pending: null, outbox: [...this.state.outbox, {id: turn.batchId, messages: [user, assistant]}]});
    try { await this.save(); }
    catch { this.emit({warning: '답변을 기기에 저장하지 못했어요. 화면을 닫기 전에 저장을 다시 시도해 주세요.'}); }
    this.emit({sending: false});
    await this.flush();
    return true;
  }
  async flush() {
    if (this.state.syncing || this.stopped || !this.state.ready) return;
    this.emit({syncing: true});
    try {
      await this.save();
      while (this.state.outbox.length && !this.stopped) {
        const batch = this.state.outbox[0];
        const reply = await this.d.request('/api/conversations', batch, this.abort.signal);
        if (reply.saved !== true) throw new Error('not_saved');
        if (this.stopped) return;
        this.emit({outbox: this.state.outbox.filter(b => b.id !== batch.id)});
        await this.save();
      }
      this.emit({warning: ''});
    } catch { this.emit({warning: '기록 동기화가 끝나지 않았어요. 저장을 다시 시도해 주세요.'}); }
    finally { this.emit({syncing: false}); }
  }
  // Explicit user acknowledgement of an uncertain request; never an automatic retry.
  async releasePending() {
    if (this.state.sending || this.stopped) return;
    const pending = this.state.pending;
    this.emit({pending: null, error: ''});
    try { await this.save(); } catch { this.emit({pending, error: '기록 상태를 저장하지 못했어요.'}); }
  }
  dispose() { this.stopped = true; this.abort.abort(); this.listeners.clear(); }
}
