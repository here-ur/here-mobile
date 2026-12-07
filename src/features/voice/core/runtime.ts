import { Conversation } from './conversation.ts';
import { checkAbort, HttpFailure, initialVoice, type Api, type Batch, type Clock, type Credentials, type Event, type PlatformHost, type Transport, type VoiceState, type VoiceStore } from './types.ts';

type Dependencies = {
  clock: Clock; uuid(): string; api: Api; host: PlatformHost;
  store(scope: string): Promise<VoiceStore>;
  transport(handlers: {event(event: Event): void; failed(reason: string): void}): Transport;
};
const reasonOf = (error: unknown) => error instanceof Error ? error.message : '음성 연결을 확인해 주세요.';
const active = (state: VoiceState) => ['preparing', 'listening', 'thinking', 'speaking', 'ending'].includes(state.phase);

/** Shared by iOS and Android. No React Native, Swift, Kotlin or provider keys in this module. */
export class VoiceRuntime {
  private d: Dependencies;
  private state: VoiceState = {...initialVoice};
  private listeners = new Set<(state: VoiceState) => void>();
  private levels = new Set<(level: number) => void>();
  private credentials?: Credentials; private accountStore?: VoiceStore; private media?: Transport;
  private conversation?: Conversation; private scope?: AbortController;
  private epoch = 0; private booting = false; private creating = false; private started = false;
  private checkingStatus = false; private closing = false; private measuring = false; private flushing = false; private gated = false;
  private connected = 0; private deadline = 0; private lastLoud = 0; private lastMeasure = 0; private nextUpload = 0;
  private clockStop?: () => void; private timeoutStop?: () => void; private pollStop?: () => void;
  private saving: Promise<void> = Promise.resolve();
  constructor(dependencies: Dependencies) {
    this.d = dependencies; this.d.host.onStop(reason => { void this.stop(reason); });
  }
  snapshot = async () => ({...this.state});
  addListener(_name: 'onState', listener: (state: VoiceState) => void) { this.listeners.add(listener); return {remove: () => this.listeners.delete(listener)}; }
  onLevel(listener: (level: number) => void) { this.levels.add(listener); return () => { this.levels.delete(listener); }; }
  private emit(update: Partial<VoiceState> = {}) { this.state = {...this.state, ...update}; for (const listener of this.listeners) listener({...this.state}); }
  private level(value: number) { for (const listener of this.levels) listener(value); }
  private valid(epoch: number) { return epoch === this.epoch && active(this.state) && this.state.phase !== 'ending'; }
  private request(path: string, body?: unknown, options?: {signal?: AbortSignal; timeout?: number}) {
    if (!this.credentials) return Promise.reject(new Error('로그인이 필요해요.'));
    return this.d.api({...this.credentials}, path, body, options);
  }
  async start(base: string, token: string, user: string, expires: number) {
    if (active(this.state) || this.booting || this.creating) throw new Error('이전 통화를 정리하고 있어요.');
    if (!base.startsWith('https://') || !token || !user || expires * 1000 - Date.now() < 90_000) throw new Error('로그인을 다시 확인해 주세요.');
    const epoch = ++this.epoch; this.booting = true; this.credentials = {base, token, user, expires};
    this.scope = new AbortController(); const signal = this.scope.signal;
    this.accountStore = undefined;
    this.emit({...initialVoice, phase: 'preparing'}); this.started = false; this.gated = false;
    this.connected = 0; this.deadline = 0; this.checkingStatus = false; this.closing = false; this.nextUpload = 0;
    try {
      this.accountStore = await this.d.store(`${base}/${user}`); checkAbort(signal);
      const pending = await this.accountStore.pending(); checkAbort(signal);
      if (pending) { this.credentials.callId = pending.id; this.emit({callId: pending.id}); throw new Error('이전 연결 종료를 확인하고 있어요. 잠시 뒤 다시 시작해 주세요.'); }
      const consent = await this.request('/api/memory-consent', undefined, {signal}); checkAbort(signal);
      if (consent.required !== false) throw new Error('대화 이용 동의를 확인해 주세요.');
      const quota = await this.request('/api/quota', undefined, {signal}); checkAbort(signal);
      const voice = quota.voice as {active_call?: boolean; call_limit_seconds?: number} | undefined;
      if (voice?.active_call) throw new Error('다른 음성 연결이 아직 종료되지 않았어요.');
      const maximum = voice?.call_limit_seconds;
      if (typeof maximum !== 'number' || !Number.isFinite(maximum) || maximum <= 0) throw new Error('음성 이용 시간을 확인하지 못했어요.');
      await this.d.host.begin(signal); checkAbort(signal);
      const media = this.d.transport({event: event => { if (this.valid(epoch)) this.accept(event, maximum); }, failed: reason => { if (this.valid(epoch)) void this.stop(reason); }});
      this.media = media;
      const offer = await media.prepare(signal); checkAbort(signal);
      const callId = this.d.uuid(); this.credentials.callId = callId; this.emit({callId});
      await this.accountStore.setPending({id: callId, uncertain: true});
      // No create was issued yet: cancellation here must not strand an uncertain call.
      if (signal.aborted) { await this.accountStore.clearPending(callId); checkAbort(signal); }
      this.creating = true;
      let response: Event;
      try {
        // Let an in-flight create settle when the user stops. Never retry creation automatically.
        response = await this.request('/api/live', {sdp: offer, dcid: 4, callId, meteringVersion: 2}, {timeout: 65_000});
        await this.accountStore.setPending({id: callId, uncertain: false});
      } catch (error) {
        if (error instanceof HttpFailure && error.status < 500) await this.accountStore.setPending({id: callId, uncertain: false});
        throw error;
      } finally { this.creating = false; }
      checkAbort(signal);
      if (typeof response.sdp !== 'string' || !response.sdp.startsWith('v=0')) throw new Error('서버의 음성 연결 정보를 확인하지 못했어요.');
      this.conversation = new Conversation({
        clock: this.d.clock, uuid: this.d.uuid, memory: response.memory === true,
        context: async (messages, signal) => (await this.request('/api/live/context', {messages}, {signal})).context,
        delegate: async (messages, signal) => {
          const result = await this.request('/api/live/delegate', {messages}, {signal, timeout: 110_000});
          return typeof result.reply === 'string' ? result.reply : '';
        },
        send: event => this.valid(epoch) && media.send(event),
        gate: closed => { if (!this.valid(epoch)) return; this.gated = closed; media.gate(closed); this.emit({phase: closed ? 'thinking' : 'listening'}); },
        quiet: signal => this.waitForQuiet(signal),
        caption: (role, text) => { if (this.valid(epoch)) this.emit({captionRole: role, caption: text}); },
        saveUser: text => this.saveUser(text), fail: reason => { if (this.valid(epoch)) void this.stop(reason); },
      });
      await media.answer(response.sdp); checkAbort(signal);
      if (!this.started) this.timeoutStop = this.d.clock.after(25_000, () => { void this.stop('음성 연결이 지연돼 종료했어요. 다시 시도해 주세요.'); });
      this.startClock();
    } catch (error) {
      if (epoch === this.epoch && this.state.phase !== 'ending') await this.stop(reasonOf(error));
    } finally {
      if (epoch === this.epoch) { this.booting = false; if (this.state.phase === 'ending') void this.pollClose(); }
    }
  }
  private accept(event: Event, maximum: number) {
    if (event.type === 'session.started' && !this.started) {
      this.started = true; this.connected = this.d.clock.now(); this.deadline = this.connected + maximum * 1000;
      this.timeoutStop?.(); this.d.host.armDeadline(maximum); this.media?.mute(this.state.muted);
      this.emit({phase: 'listening'}); this.startClock(); void this.pollStatus();
    } else if (event.type === 'session.closed') { void this.stop('대화를 마쳤어요.'); }
    else if (event.type === 'error') { void this.stop('음성 연결에 문제가 생겼어요. 다시 시작해 주세요.'); }
    else this.conversation?.accept(event);
  }
  private startClock() {
    this.clockStop?.(); this.pollStop?.();
    this.clockStop = this.d.clock.every(100, () => { void this.measure(); this.checkDeadline(); });
    this.pollStop = this.d.clock.every(1000, () => {
      if (this.state.phase === 'ending') { void this.pollClose(); return; }
      if (this.started) {
        this.emit({elapsed: Math.max(0, Math.floor((this.d.clock.now() - this.connected)/1000)), remaining: Math.max(0, Math.floor((this.deadline-this.d.clock.now())/1000))});
        void this.pollStatus();
      }
      void this.flush();
    });
  }
  private checkDeadline() {
    if (this.state.phase === 'ending') return;
    if (this.deadline > 0 && this.d.clock.now() >= this.deadline) void this.stop('음성 이용 시간이 끝났어요.');
    else if (this.credentials && Date.now() >= this.credentials.expires * 1000 - 30_000) void this.stop('로그인 갱신을 위해 대화를 마쳤어요. 다시 시작할 수 있어요.');
  }
  private async measure() {
    if (this.measuring || !this.media || this.state.phase === 'ending') return;
    this.measuring = true; const epoch = this.epoch, media = this.media;
    try {
      const value = await media.levels(); if (!this.valid(epoch) || media !== this.media) return;
      this.lastMeasure = this.d.clock.now(); if (value.output > 0.015) this.lastLoud = this.lastMeasure;
      this.level(Math.min(1, Math.max(this.state.muted ? 0 : value.input, this.gated ? 0 : value.output) * 3));
      if (this.started && !this.gated) {
        const phase = value.output > 0.015 ? 'speaking' : 'listening';
        if (phase !== this.state.phase) this.emit({phase});
      }
    } catch { /* The transport failure callback owns connection loss. */ }
    finally { this.measuring = false; }
  }
  private async waitForQuiet(signal: AbortSignal) {
    const began = this.d.clock.now(); this.lastLoud = began;
    while (this.d.clock.now() - this.lastLoud < 300 || this.lastMeasure < began || this.d.clock.now() - this.lastMeasure > 250) {
      await this.d.clock.sleep(50, signal); checkAbort(signal);
      if (this.d.clock.now() - began > 8000) throw new Error('이전 음성을 정리하지 못했어요. 다시 연결해 주세요.');
    }
  }
  async setMuted(value: boolean) {
    if (!this.started || this.state.phase === 'ending') return;
    this.media?.mute(value); this.media?.send({type: value ? 'session.input_audio.mute' : 'session.input_audio.unmute'}); this.emit({muted: value});
  }
  async stop(reason = '대화를 마쳤어요.') {
    if (!active(this.state)) return;
    if (this.state.phase !== 'ending') {
      this.emit({phase: 'ending', message: reason}); this.level(0); this.scope?.abort(); this.timeoutStop?.();
      this.conversation?.close(); this.conversation = undefined;
      this.media?.send({type: 'session.close'}); this.media?.close(); this.media = undefined;
      // Native cleanup time is bounded by the OS; the persisted pending call survives suspension.
      void this.d.host.beginCleanup().catch(() => {}); this.startClock();
    }
    await this.pollClose();
  }
  private async pollClose() {
    if (this.closing || this.state.phase !== 'ending' || !this.credentials) return;
    const epoch = this.epoch; this.closing = true;
    try {
      const pending = await this.accountStore?.pending();
      if (epoch !== this.epoch) return;
      if (!pending) { if (!this.booting && !this.creating) await this.finish(); return; }
      try { await this.request('/api/live/close', {callId: pending.id}, {timeout: 8000}); } catch { }
      if (epoch !== this.epoch || this.booting || this.creating) return;
      if (pending.uncertain) {
        const known = await this.request(`/api/live/status?callId=${pending.id}`, undefined, {timeout: 5000});
        if (typeof known.closed !== 'boolean') throw new Error('생성 결과를 확인하지 못했어요.');
        if (epoch !== this.epoch) return;
        await this.accountStore!.setPending({...pending, uncertain: false});
      }
      const quota = await this.request('/api/quota');
      if (epoch !== this.epoch || this.creating || this.booting) return;
      if ((quota.voice as {active_call?: boolean} | undefined)?.active_call === false) {
        await this.accountStore!.clearPending(pending.id); await this.finish();
      }
    } catch { if (epoch === this.epoch) this.emit({message: '마이크는 꺼졌어요. 서버의 종료 확인을 기다리고 있어요.'}); }
    finally { if (epoch === this.epoch) this.closing = false; }
  }
  private async pollStatus() {
    if (this.checkingStatus || !this.started || this.state.phase === 'ending') return;
    this.checkingStatus = true; const epoch = this.epoch, before = this.d.clock.now();
    try {
      const result = await this.request(`/api/live/status?callId=${this.state.callId}`, undefined, {timeout: 5000, signal: this.scope?.signal});
      if (!this.valid(epoch)) return;
      if (result.closed === true) { void this.stop('음성 대화가 종료됐어요.'); return; }
      if (result.started === true && typeof result.deadline_at === 'number' && typeof result.server_now === 'number'
        && Number.isFinite(result.deadline_at) && Number.isFinite(result.server_now)) {
        this.deadline = before + Math.max(0, result.deadline_at-result.server_now)*1000;
        this.d.host.armDeadline(Math.max(0, (this.deadline-this.d.clock.now())/1000));
      }
    } catch { /* Local monotonic and native deadlines remain armed. */ }
    finally { if (epoch === this.epoch) this.checkingStatus = false; }
  }
  private async finish() {
    this.clockStop?.(); this.pollStop?.(); this.timeoutStop?.();
    this.started = false; this.deadline = 0; this.level(0);
    await this.d.host.finish();
    this.emit({phase: 'ended', remaining: 0}); await this.saving; void this.flush();
  }
  async recover(base: string, token: string, user: string) {
    if (this.booting || this.media || !token || !user) return;
    if (active(this.state) && (this.credentials?.user !== user || this.credentials.base !== base)) return;
    if (this.state.phase === 'ending') {
      this.credentials = {...this.credentials!, token}; void this.pollClose(); return;
    }
    const epoch = ++this.epoch; this.credentials = {base, token, user, expires: 0};
    const store = await this.d.store(`${base}/${user}`); if (epoch !== this.epoch) return;
    this.closing = false; this.accountStore = store; const pending = await store.pending(); if (epoch !== this.epoch) return;
    if (pending) { this.credentials.callId = pending.id; this.emit({...initialVoice, phase: 'ending', callId: pending.id, message: '이전 연결을 정리하고 있어요.'}); this.startClock(); void this.pollClose(); }
    void this.flush();
  }
  async refreshCredentials(base: string, token: string, user: string, expires: number) {
    if (base !== this.credentials?.base || user !== this.credentials.user || !token) return;
    this.credentials = {...this.credentials, base, token, user, expires}; if (this.state.phase === 'ending') void this.pollClose();
  }
  async reset() {
    if (active(this.state) || this.booting || this.creating) throw new Error('통화가 종료된 뒤 로그아웃해 주세요.');
    this.epoch++; this.clockStop?.(); this.pollStop?.(); this.timeoutStop?.(); this.credentials = undefined;
    this.accountStore = undefined; this.emit({...initialVoice}); this.level(0);
  }
  private saveUser(text: string) {
    const store = this.accountStore, epoch = this.epoch; if (!store) return;
    const points = [...text]; const batches: Batch[] = [];
    while (points.length) batches.push({id: this.d.uuid(), messages: [{id: this.d.uuid(), role: 'user', content: points.splice(0, 3500).join(''), at: Date.now()}]});
    this.saving = this.saving.then(async () => { for (const batch of batches) await store.append(batch); }).catch(() => {
      if (epoch === this.epoch) this.emit({storageWarning: '이번 발언을 기기에 저장하지 못했어요.'});
    });
  }
  private async flush() {
    if (this.flushing || !this.accountStore || !this.credentials || this.d.clock.now() < this.nextUpload) return;
    this.flushing = true; const store = this.accountStore, credentials = {...this.credentials}, epoch = this.epoch;
    try {
      await this.saving;
      while (epoch === this.epoch) {
        const batch = await store.first(); if (!batch || epoch !== this.epoch) return;
        const result = await this.d.api(credentials, '/api/conversations', batch);
        if (epoch !== this.epoch) return;
        if (result.saved !== true) throw new Error('save_unconfirmed');
        await store.acknowledge(batch.id); this.emit({storageWarning: ''});
      }
    } catch {
      if (epoch === this.epoch) { this.nextUpload = this.d.clock.now()+30_000; this.emit({storageWarning: '기록 저장을 기다리고 있어요. 기기의 암호화된 기록은 유지돼요.'}); }
    } finally { this.flushing = false; }
  }
}
