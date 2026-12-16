import { historyMessageId } from '../../history/message-origin.ts';
import { isVoiceQuota, secondsLeft } from './quota.ts';
import { InputMeter } from './speech.ts';
import { CallPreferences } from './call-preferences.ts';
import { RealtimeConversation, readTurnPrompts } from './realtime-conversation.ts';
import { checkAbort, HttpFailure, initialVoice, type Api, type Batch, type Clock, type Credentials, type Event, type PlatformHost, type Transport, type VoiceState, type VoiceStore } from './types.ts';

type TransportHandlers = {event(event: Event): void; failed(reason: string): void};
type PreparedOffer = {
  user: string;
  media: Transport;
  offer: Promise<string | null>;
  controller: AbortController;
  cancelExpiry(): void;
  release(): void;
  handlers?: TransportHandlers;
};
type Dependencies = {
  clock: Clock; uuid(): string; sha256(value: string): Promise<string>; api: Api; host: PlatformHost;
  store(scope: string): Promise<VoiceStore>;
  transport(handlers: TransportHandlers): Transport;
};
const reasonOf = (error: unknown) => error instanceof Error ? error.message : '음성 연결을 확인해 주세요.';
const active = (state: VoiceState) => ['preparing', 'listening', 'thinking', 'speaking', 'ending'].includes(state.phase);

/** Shared by iOS and Android. No React Native, Swift, Kotlin or provider keys in this module. */
export class VoiceRuntime {
  private expectedSession?: {model: string; voice: string; digest: string};
  private settingsVersion = 0;
  private confirmedInstructions = '';
  private d: Dependencies;
  private prepared?: PreparedOffer;
  private state: VoiceState = {...initialVoice};
  private listeners = new Set<(state: VoiceState) => void>();
  private inputMeter = new InputMeter();
  private levels = new Set<(level: number) => void>();
  private credentials?: Credentials; private accountStore?: VoiceStore; private media?: Transport;
  private conversation?: RealtimeConversation; private openingInstructions = ''; private scope?: AbortController;
  private callPreferences?: CallPreferences;
  private epoch = 0; private booting = false; private creating = false; private started = false;
  private checkingStatus = false; private closing = false; private measuring = false; private flushing = false; private gated = false;
  private connected = 0; private deadline = 0; private nextUpload = 0;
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
  // No account token, microphone, native audio session or remote signaling on the home screen.
  prepare(user: string) {
    if (!user || active(this.state) || this.booting || this.creating) return;
    this.prepared?.release();
    const controller = new AbortController();
    const release = () => {
      if (this.prepared !== entry) return;
      this.prepared = undefined;
      entry.cancelExpiry();
      controller.abort();
      entry.media.close();
    };
    let media: Transport;
    try {
      media = this.d.transport({
        event: event => entry.handlers?.event(event),
        failed: reason => entry.handlers ? entry.handlers.failed(reason) : release(),
      });
    } catch { return; }
    const entry: PreparedOffer = {
      user, media, controller, release,
      cancelExpiry: this.d.clock.after(60_000, release),
      offer: media.prepareOffer(controller.signal).catch(() => { release(); return null; }),
    };
    this.prepared = entry;
    return release;
  }

  async start(base: string, token: string, user: string, expires: number, onConsentRequired?: () => void) {
    if (active(this.state) || this.booting || this.creating) throw new Error('이전 통화를 정리하고 있어요.');
    if (!base.startsWith('https://') || !token || !user || expires * 1000 - Date.now() < 90_000) throw new Error('로그인을 다시 확인해 주세요.');
    const epoch = ++this.epoch; this.booting = true; this.credentials = {base, token, user, expires};
    this.scope = new AbortController(); const signal = this.scope.signal;
    // Take ownership before navigation blur or the first await can dispose the peer.
    if (this.prepared?.user !== user) this.prepared?.release();
    const prepared = this.prepared;
    this.prepared = undefined;
    let maximum = 0;
    const handlers: TransportHandlers = {
      event: event => { if (maximum > 0 && this.valid(epoch)) this.accept(event, maximum); },
      failed: reason => { if (this.valid(epoch)) void this.stop(reason); },
    };
    if (prepared) {
      prepared.cancelExpiry();
      prepared.handlers = handlers;
      this.media = prepared.media;
      signal.addEventListener('abort', () => prepared.controller.abort(), {once:true});
    }
    this.accountStore = undefined;
    this.expectedSession = undefined;
    this.confirmedInstructions = '';
    this.inputMeter = new InputMeter();
    this.emit({...initialVoice, phase: 'preparing'}); this.started = false; this.gated = false;
    this.connected = 0; this.deadline = 0; this.checkingStatus = false; this.closing = false; this.nextUpload = 0;
    try {
      this.accountStore = await this.d.store(`${base}/${user}`); checkAbort(signal);
      const pending = await this.accountStore.pending(); checkAbort(signal);
      if (pending) { this.credentials.callId = pending.id; this.emit({callId: pending.id}); throw new Error('이전 연결 종료를 확인하고 있어요. 잠시 뒤 다시 시작해 주세요.'); }
      const getOffer = async () => {
        if (prepared) {
          const offer = await prepared.offer;
          checkAbort(signal);
          if (offer) return offer;
          prepared.media.close();
        }
        this.media = this.d.transport(handlers);
        return this.media.prepareOffer(signal);
      };
      const [consent, quota, offer] = await Promise.all([
        this.request('/api/memory-consent', undefined, {signal}),
        this.request('/api/quota', undefined, {signal}),
        getOffer(),
      ]);
      checkAbort(signal);
      const media = this.media;
      if (!media) throw Error('음성 연결을 준비하지 못했어요.');
      if (consent.required !== false) {
        if (consent.required === true) onConsentRequired?.();
        throw new Error('대화 이용 동의를 확인해 주세요.');
      }
      const voice = quota.voice as {active_call?: boolean; call_limit_seconds?: number} | undefined;
      if (voice?.active_call) throw new Error('다른 음성 연결이 아직 종료되지 않았어요.');
      if (isVoiceQuota(voice)) {
        if (!secondsLeft(voice.week)) throw new Error('이번 주 음성 한도를 모두 이용했어요.');
        if (!secondsLeft(voice.day)) throw new Error('오늘 음성 한도를 모두 이용했어요.');
      }
      const limit = voice?.call_limit_seconds;
      if (typeof limit !== 'number' || !Number.isFinite(limit) || limit <= 0) throw new Error('음성 이용 시간을 확인하지 못했어요.');
      maximum = limit;
      await this.d.host.begin(signal); checkAbort(signal);
      await media.attachMicrophone(signal); checkAbort(signal);
      const callId = this.d.uuid(); this.credentials.callId = callId; this.emit({callId});
      await this.accountStore.setPending({id: callId, uncertain: true});
      // No create was issued yet: cancellation here must not strand an uncertain call.
      if (signal.aborted) { await this.accountStore.clearPending(callId); checkAbort(signal); }
      this.creating = true;
      let response: Event;
      try {
        // Let an in-flight create settle when the user stops. Never retry creation automatically.
        response = await this.request('/api/live/manual', {sdp: offer, protocol: 'realtime-manual-v1', callId, meteringVersion: 2}, {timeout: 65_000});
        await this.accountStore.setPending({id: callId, uncertain: false});
      } catch (error) {
        if (error instanceof HttpFailure && error.status < 500) await this.accountStore.setPending({id: callId, uncertain: false});
        throw error;
      } finally { this.creating = false; }
      checkAbort(signal);
      if (typeof response.sdp !== 'string' || !response.sdp.startsWith('v=0')) throw new Error('서버의 음성 연결 정보를 확인하지 못했어요.');
      if (response.protocol !== 'realtime-manual-v1' || typeof response.openingInstructions !== 'string'
        || typeof response.model !== 'string' || typeof response.voice !== 'string'
        || typeof response.instructionsSha256 !== 'string' || !/^[0-9a-f]{64}$/.test(response.instructionsSha256)) {
        throw new Error('서버에서 음성 대화를 준비하지 못했어요.');
      }
      this.expectedSession = {model: response.model, voice: response.voice, digest: response.instructionsSha256};
      this.openingInstructions = response.openingInstructions;
      const preferences = response.memory === true ? new CallPreferences() : undefined;
      this.callPreferences = preferences;
      let firstTranscript = true;
      const save = (role: 'user' | 'assistant', text: string, opening = false) => {
        if (response.memory !== true) return;
        this.saveTranscript(text, firstTranscript, role, opening && response.onboardingOpening === true ? callId : undefined);
        firstTranscript = false;
      };
      this.conversation = new RealtimeConversation({
        turnPrompts: readTurnPrompts(response.voiceTurnPrompts),
        clock: this.d.clock,
        phase: phase => { if (this.valid(epoch)) this.emit({phase}); },
        prepare: async (messages, signal) => {
          const pending = preferences?.beginLookup() ?? [];
          const facts = await this.request('/api/live/context', {
            messages, protocol: 'realtime-manual-v1', ...(pending.length > 0 && {pendingPreferenceTurns: pending}),
          }, {signal, timeout: 35_000});
          checkAbort(signal);
          if (!facts.context || typeof facts.context !== 'object' || Array.isArray(facts.context)) {
            throw new Error('대화 맥락을 불러오지 못했어요.');
          }
          preferences?.accept(facts.context as Event, facts.pendingPreferenceIds, pending);
          return JSON.stringify({context: facts.context, search: facts.search ?? null});
        },
        shortReplyFacts: () => preferences?.forShortReply() ?? '',
        send: event => this.valid(epoch) && media.send(event),
        gate: closed => {
          if (!this.valid(epoch)) return;
          this.gated = closed;
          media.gate(closed);
        },
        caption: (role, text) => { if (this.valid(epoch)) this.emit({captionRole: role, caption: text}); },
        saveAssistant: (text, opening) => save('assistant', text, opening),
        saveUser: text => save('user', text),
        fail: reason => { if (this.valid(epoch)) void this.stop(reason); },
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
    if (event.type === 'session.created' || event.type === 'session.updated') {
      void this.confirmSettings(event, maximum);
      return;
    }
    if (this.started || event.type === 'error') this.conversation?.accept(event);
  }
  private async confirmSettings(event: Event, maximum: number) {
    const expected = this.expectedSession;
    if (!expected) return;
    const epoch = this.epoch;
    const version = ++this.settingsVersion;
    const session = event.session as {
      model?: unknown; instructions?: unknown;
      audio?: {output?: {voice?: unknown}; input?: {transcription?: {model?: unknown}; turn_detection?: {create_response?: unknown; interrupt_response?: unknown}}};
    } | undefined;
    const input = session?.audio?.input;
    const instructions = session?.instructions;
    const matches = session?.model === expected.model && session?.audio?.output?.voice === expected.voice
      && input?.turn_detection?.create_response === false && input.turn_detection.interrupt_response === true
      && input.transcription?.model === 'gpt-4o-transcribe' && typeof instructions === 'string';

    if (this.started) {
      if (!matches || instructions !== this.confirmedInstructions) void this.stop('통화 중 음성 설정이 변경됐어요.');
      return;
    }
    // Realtime can announce its defaults first. Its server-configured update
    // follows. The mic and greeting wait for that event under the startup timer.
    if (!matches) return;
    try {
      const digest = await this.d.sha256(instructions);
      if (digest !== expected.digest || !this.valid(epoch) || version !== this.settingsVersion) return;
    } catch {
      if (this.valid(epoch) && version === this.settingsVersion) void this.stop('음성 설정을 확인하지 못했어요.');
      return;
    }
    this.started = true;
    this.confirmedInstructions = instructions;
    this.connected = this.d.clock.now();
    this.deadline = this.connected + maximum * 1000;
    this.timeoutStop?.();
    this.d.host.armDeadline(maximum);
    this.media?.mute(this.state.muted);
    this.emit({phase: 'listening'});
    this.startClock();
    void this.pollStatus();
    this.conversation?.start(this.openingInstructions);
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
      this.level(Math.min(1, Math.max(this.state.muted ? 0 : this.inputMeter.sample(value.input), this.gated ? 0 : value.output) * 3));
      if (this.started && !this.gated) {
        const phase = value.output > 0.015 ? 'speaking' : 'listening';
        if (phase !== this.state.phase) this.emit({phase});
      }
    } catch { /* The transport failure callback owns connection loss. */ }
    finally { this.measuring = false; }
  }
  async setMuted(value: boolean) {
    if (!this.started || this.state.phase === 'ending') return;
    this.media?.mute(value); this.emit({muted: value});
  }
  async stop(reason = '대화를 마쳤어요.') {
    if (!active(this.state)) return;
    if (this.state.phase !== 'ending') {
      this.emit({phase: 'ending', message: reason}); this.level(0); this.scope?.abort(); this.timeoutStop?.();
      this.conversation?.close(); this.conversation = undefined;
      this.callPreferences = undefined;
      this.media?.close(); this.media = undefined;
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
    this.prepared?.release();
    if (active(this.state) || this.booting || this.creating) throw new Error('통화가 종료된 뒤 로그아웃해 주세요.');
    this.epoch++; this.clockStop?.(); this.pollStop?.(); this.timeoutStop?.(); this.credentials = undefined;
    this.accountStore = undefined; this.emit({...initialVoice}); this.level(0);
  }
  private saveTranscript(text: string, firstTranscript: boolean, role: 'user' | 'assistant', openingBatchId?: string) {
    const store = this.accountStore, epoch = this.epoch; if (!store) return;
    const points = [...text]; const batches: Batch[] = [];
    const at = Date.now();
    while (points.length) {
      const id = historyMessageId(this.d.uuid(), firstTranscript && !batches.length ? 'voiceStart' : 'voice');
      const message = {id, role, content: points.splice(0, 3500).join(''), at: at + batches.length};
      batches.push({id: openingBatchId && !batches.length ? openingBatchId : this.d.uuid(), messages: [message]});
      this.callPreferences?.record(message);
    }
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
        for (const message of batch.messages) this.callPreferences?.acknowledge(message.id);
        await store.acknowledge(batch.id); this.emit({storageWarning: ''});
      }
    } catch {
      if (epoch === this.epoch) { this.nextUpload = this.d.clock.now()+30_000; this.emit({storageWarning: '기록 저장을 기다리고 있어요. 기기의 암호화된 기록은 유지돼요.'}); }
    } finally { this.flushing = false; }
  }
}
