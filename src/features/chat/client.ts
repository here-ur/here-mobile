import { speechText } from '../voice/core/speech.ts';
import { historyMessageId, messageOrigin } from '../history/message-origin.ts';
export type ChatMessage = {id: string; role: 'user' | 'assistant'; content: string; at: number};
export type ChatBatch = {id: string; messages: ChatMessage[]};
export type Cursor = {at: string; id: string};
export type PendingTurn = {batchId: string; userMessageId: string; assistantMessageId: string; userAt: number; assistantAt: number};
export type ChatDocument = {queued?: ChatMessage[]; messages: ChatMessage[]; outbox: ChatBatch[]; pending: PendingTurn | null};
export type ChatState = ChatDocument & {queued: ChatMessage[]; loading: boolean; sending: boolean; syncing: boolean; error: string; warning: string; cursor: Cursor | null; ready: boolean};
export const emptyChat: ChatState = {queued: [], messages: [], outbox: [], pending: null, loading: false, sending: false, syncing: false, error: '', warning: '', cursor: null, ready: false};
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
function modelTurn(message: ChatMessage, latest: boolean): ChatMessage | null {
  if (latest) return message;
  const origin = messageOrigin(message.id);
  if (origin === 'text') return message;
  if (origin === 'voice') {
    const content = speechText(message.content).trim();
    return content ? {...message, content} : null;
  }
  // Older records don't identify the microphone. Only discard bracketed
  // noise-only annotations, including truncated ASR labels like "[lip smack".
  if (/^[[(（【〈<]/u.test(message.content.trim()) && !speechText(message.content)) return null;
  return message;
}

function separatesConversation(earlier: number, later: number) {
  const minutes = (later - earlier) / 60000;
  return minutes >= 240 || (minutes >= 30 && new Date(earlier).toDateString() !== new Date(later).toDateString());
}

function chatRequestContext(timeline: ChatMessage[]) {
  const rows = timeline.flatMap((message, i) => modelTurn(message, i === timeline.length - 1) ?? []);
  let boundary = 0;
  let lastUser = -1;
  for (let i = 0; i < rows.length; i++) {
    const row = rows[i];
    if (i > 0 && separatesConversation(rows[i - 1].at, row.at)) boundary = i;
    else if (row.role === 'user' && lastUser >= boundary && separatesConversation(rows[lastUser].at, row.at)) boundary = i;
    if (row.role === 'user') lastUser = i;
  }

  type WireMessage = Pick<ChatMessage, 'role' | 'content'>;
  const messages: WireMessage[] = [];
  const previousMessages: WireMessage[] = [];
  let chars = 0;
  for (let i = rows.length - 1; i >= 0; i--) {
    const {role, content} = rows[i];
    if (content.length > 8000) continue;
    chars += content.length;
    if (chars > 60000 || messages.length + previousMessages.length >= 60) break;
    (i < boundary ? previousMessages : messages).unshift({role, content});
  }
  const gapMinutes = rows.length > 1 ? Math.max(0, Math.floor((rows.at(-1)!.at - rows.at(-2)!.at) / 60000)) : undefined;
  return {messages, previousMessages, gapMinutes};
}

export function chatContext(messages: ChatMessage[]) {
  return chatRequestContext(messages).messages;
}
function readMessages(value: unknown): ChatMessage[] {
  if (!Array.isArray(value) || value.some(m => !m || typeof m.id !== 'string' || !['user', 'assistant'].includes(m.role) || typeof m.content !== 'string' || !Number.isFinite(m.at))) throw new Error('대화 기록 형식을 확인하지 못했어요.');
  return value;
}

/** One account, one serial generation. Only immutable history uploads are retried. */
export class ChatClient {
  // Only locally published turns get an entry animation. History and outbox data stay serializable.
  private arrivals = new WeakMap<ChatMessage, number>();
  arrivalTime(message: ChatMessage) { return this.arrivals.get(message); }
  private visit = 0;
  private lastSentVisit = -1;
  beginVisit() { this.visit++; }
  private draft = '';
  getDraft() { return this.draft; }
  setDraft(value: string) { this.draft = value; }
  private state: ChatState = {...emptyChat};
  private listeners = new Set<(state: ChatState) => void>();
  private abort = new AbortController();
  private stopped = false;
  private retryTimer?: ReturnType<typeof setTimeout>;
  private retryDelay = 2000;
  private writes: Promise<unknown> = Promise.resolve();
  private d: Dependencies;
  constructor(dependencies: Dependencies) { this.d = dependencies; }
  snapshot = () => this.state;
  subscribe = (listener: (state: ChatState) => void) => { this.listeners.add(listener); listener(this.state); return () => { this.listeners.delete(listener); }; };
  private emit(patch: Partial<ChatState>) { if (this.stopped) return; this.state = {...this.state, ...patch}; for (const listener of this.listeners) listener(this.state); }
  private save() {
    const value = {queued: this.state.queued, messages: this.state.messages, outbox: this.state.outbox, pending: this.state.pending};
    const result = this.writes.then(() => this.d.store.save(value)); this.writes = result.catch(() => {}); return result;
  }
  async load() {
    if (this.state.loading || this.stopped) return;
    this.emit({loading: true});
    try {
      const saved = await this.d.store.load(); if (this.stopped) return;
      if (saved) this.emit({...saved,queued:saved.queued ?? [],messages:mergeMessages(saved.messages,this.state.messages)});
      this.emit({ready: true, loading: false});
      await this.refresh();
    } catch { this.emit({loading: false, error: '기기의 대화 기록을 열지 못했어요. 다시 시도해 주세요.'}); }
  }
  async openGreeting() {
    try {
      const result = await this.d.request('/api/onboarding',{action:'open_chat'},this.abort.signal);
      if (!result.message || this.stopped) return;
      const [message] = readMessages([result.message]);
      this.arrivals.set(message,performance.now());
      this.emit({messages:mergeMessages(this.state.messages,[message]),error:''});
      if (this.state.ready) await this.save();
    } catch (e) { this.emit({error:e instanceof Error ? e.message : '첫 메시지를 열지 못했어요.'}); }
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
  // Waiting messages stay outside model history until the previous answer is known.
  // A restored queue requires an explicit resume. Never replay an uncertain turn.
  enqueue(content: string) {
    content = content.trim();
    const {ready, loading, sending, pending, queued} = this.state;
    if (!content || content.length > 8000 || !ready || loading || this.stopped || (!sending && (pending || queued.length))) return false;
    const user: ChatMessage = {id: historyMessageId(this.d.uuid(), 'text'), role: 'user', content, at: Date.now()};
    this.arrivals.set(user, performance.now());
    this.emit({queued: [...queued, user]});
    if (sending) void this.save().catch(() => this.retryLocalSave());
    else this.resumeQueue();
    return true;
  }
  resumeQueue() {
    if (!this.state.queued.length || this.state.loading || this.state.sending || this.state.pending || this.stopped) return;
    void this.generate(this.state.queued[0]);
  }
  async discardWaiting(id: string) {
    if (this.stopped || this.state.loading || this.state.sending || this.state.pending) return;
    this.emit({queued: this.state.queued.filter(m => m.id !== id), error: ''});
    try { await this.save(); } catch { this.retryLocalSave(); }
  }
  async send(content: string) {
    content = content.trim();
    if (!content || content.length > 8000 || !this.state.ready || this.state.loading || this.state.sending || this.state.pending || this.state.queued.length || this.stopped) return false;
    return this.generate({id: this.d.uuid(), role: 'user', content, at: Date.now()});
  }
  private async generate(next: ChatMessage) {
    const queued = this.state.queued[0] === next;
    const visit = this.visit;
    // Server history v2 stores pairs. Assign the timestamp on promotion to keep
    // the same order after a reload, including when the server clock is ahead.
    const userAt = Math.max(Date.now(), (this.state.messages.at(-1)?.at ?? 0) + 1);
    const turn = {batchId: this.d.uuid(), userMessageId: historyMessageId(next.id, this.lastSentVisit === visit ? 'text' : 'textStart'), assistantMessageId: historyMessageId(this.d.uuid(), 'text'), userAt, assistantAt: userAt+1};
    const user: ChatMessage = {...next, id: turn.userMessageId, at: userAt};
    this.arrivals.set(user, this.arrivals.get(next) ?? performance.now());
    const previous = this.state.messages;
    const restore = (error: string) => {
      this.emit({messages: previous, queued: queued ? [next, ...this.state.queued] : this.state.queued, pending: null, sending: false, error});
    };
    this.emit({queued: queued ? this.state.queued.slice(1) : this.state.queued, messages: [...previous, user], pending: turn, sending: true, error: ''});
    try { await this.save(); }
    catch { restore('메시지를 기기에 보관하지 못해 보내지 않았어요.'); if (this.state.queued.length) this.retryLocalSave(); return false; }
    if (this.stopped) return false;
    let reply: Record<string, unknown>;
    try {
      reply = await this.d.request('/api/chat', {...chatRequestContext(this.state.messages), history: turn}, this.abort.signal);
      if (this.stopped) return false;
      if (typeof reply.reply !== 'string' || !reply.reply.trim() || reply.reply.length > 8000 || typeof reply.crisis !== 'boolean' || typeof reply.suggest !== 'boolean') throw new Error('답변을 확인하지 못했어요.');
    } catch (e) {
      if (e instanceof ChatRequestError && e.status >= 400 && e.status < 500) {
        restore(e.message);
        try { await this.save(); } catch { this.retryLocalSave(); }
        return false;
      }
      this.lastSentVisit = visit;
      this.emit({sending: false, error: '답변을 확인하지 못했어요. 기록을 새로고침해 확인해 주세요. 같은 메시지는 자동으로 다시 보내지 않아요.'});
      return true; // User text is already durably kept. Do not duplicate the draft.
    }
    this.lastSentVisit = visit;
    const assistant: ChatMessage = {id: turn.assistantMessageId, role: 'assistant', content: String(reply.reply).trim(), at: typeof reply.assistantAt === 'number' && Number.isFinite(reply.assistantAt) ? Math.max(reply.assistantAt, turn.userAt+1) : Math.max(Date.now(), turn.userAt+1)};
    this.arrivals.set(assistant, performance.now());
    this.emit({messages: mergeMessages(this.state.messages, [assistant]), pending: null, outbox: [...this.state.outbox, {id: turn.batchId, messages: [user, assistant]}]});
    try { await this.save(); }
    catch {
      this.emit({sending: false});
      this.retryLocalSave();
      return true;
    }
    if (this.stopped) return false;
    if (this.state.queued.length) void this.generate(this.state.queued[0]);
    else this.emit({sending: false});
    await this.flush();
    return true;
  }
  private scheduleRetry() {
    if (this.stopped || this.retryTimer !== undefined) return;
    this.retryTimer = setTimeout(() => {
      this.retryTimer = undefined;
      void this.flush();
    }, this.retryDelay);
    this.retryDelay = Math.min(60_000, this.retryDelay * 2);
  }
  private retryLocalSave() {
    this.emit({warning: '기기에 대화 기록을 저장하지 못했어요. 저장 공간을 확인해 주세요.'});
    this.scheduleRetry();
  }
  async flush() {
    if (this.state.syncing || this.stopped || !this.state.ready) return;
    if (!this.state.outbox.length && !this.state.warning) return;
    clearTimeout(this.retryTimer);
    this.retryTimer = undefined;
    this.emit({syncing: true});
    try {
      if (this.state.warning) {
        await this.save();
        this.emit({warning: ''});
      }
      while (this.state.outbox.length && !this.stopped) {
        const batch = this.state.outbox[0];
        // Only retry immutable history, never a generation or an uncertain user turn.
        try {
          const reply = await this.d.request('/api/conversations', batch, this.abort.signal);
          if (reply.saved !== true) throw new Error('not_saved');
        } catch {
          this.scheduleRetry();
          return;
        }
        if (this.stopped) return;
        this.retryDelay = 2000;
        this.emit({outbox: this.state.outbox.filter(b => b.id !== batch.id)});
        await this.save();
      }
      this.retryDelay = 2000;
    } catch { this.retryLocalSave(); }
    finally { this.emit({syncing: false}); }
  }
  // Explicit user acknowledgement of an uncertain request; never an automatic retry.
  async releasePending() {
    if (this.state.sending || this.stopped) return;
    const pending = this.state.pending;
    this.emit({pending: null, error: ''});
    try { await this.save(); } catch { this.emit({pending, error: '기록 상태를 저장하지 못했어요.'}); }
  }
  dispose() { this.stopped = true; clearTimeout(this.retryTimer); this.abort.abort(); this.listeners.clear(); }
}
