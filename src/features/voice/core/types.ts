export type VoicePhase = 'idle' | 'preparing' | 'listening' | 'thinking' | 'speaking' | 'ending' | 'ended' | 'error';
export type VoiceState = {
  phase: VoicePhase; muted: boolean; message: string; caption: string; captionRole: string;
  elapsed: number; remaining: number; callId: string; storageWarning: string;
};
export const initialVoice: VoiceState = {
  phase: 'idle', muted: false, message: '', caption: '', captionRole: '', elapsed: 0, remaining: 0, callId: '', storageWarning: '',
};
export type Credentials = {base: string; token: string; user: string; expires: number; callId?: string};
export type Event = Record<string, unknown>;
export type Message = {role: 'user' | 'assistant'; content: string};
export type Batch = {id: string; messages: {id: string; role: Message['role']; content: string; at: number}[]};
export type PendingCall = {id: string; uncertain: boolean};
export interface VoiceStore {
  pending(): Promise<PendingCall | null>;
  setPending(call: PendingCall): Promise<void>;
  clearPending(id: string): Promise<void>;
  append(batch: Batch): Promise<void>;
  first(): Promise<Batch | null>;
  acknowledge(id: string): Promise<void>;
}
export interface Clock {
  now(): number;
  after(ms: number, callback: () => void): () => void;
  every(ms: number, callback: () => void): () => void;
  sleep(ms: number, signal?: AbortSignal): Promise<void>;
}
export interface Transport {
  prepareOffer(signal: AbortSignal): Promise<string>;
  attachMicrophone(signal: AbortSignal): Promise<void>;
  answer(sdp: string): Promise<void>;
  send(event: Event): boolean;
  mute(value: boolean): void;
  gate(value: boolean): void;
  levels(): Promise<{input: number; output: number}>;
  close(): void;
}
export interface PlatformHost {
  begin(signal: AbortSignal): Promise<void>;
  beginCleanup(): Promise<void>;
  finish(): Promise<void>;
  armDeadline(seconds: number): void;
  onStop(callback: (reason: string) => void): () => void;
}
export type Api = (credentials: Credentials, path: string, body?: unknown, options?: {signal?: AbortSignal; timeout?: number}) => Promise<Event>;
export class HttpFailure extends Error {
  status: number;
  constructor(message: string, status: number) { super(message); this.status = status; }
}
export function abortError() { const e = new Error('작업이 취소됐어요.'); e.name = 'AbortError'; return e; }
export function checkAbort(signal: AbortSignal) { if (signal.aborted) throw abortError(); }
