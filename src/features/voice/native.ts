import { requireNativeModule, requireNativeView } from 'expo';
import type { ViewProps } from 'react-native';

export type VoiceState = {
  phase: 'idle' | 'preparing' | 'listening' | 'thinking' | 'speaking' | 'ending' | 'ended' | 'error';
  muted: boolean; message: string; caption: string; captionRole: string;
  elapsed: number; remaining: number; callId: string;
  storageWarning: string;
};
export const initialVoice: VoiceState = {
  phase: 'idle', muted: false, message: '', caption: '', captionRole: '', elapsed: 0, remaining: 0, callId: '', storageWarning: '',
};
type VoiceModule = {
  snapshot(): Promise<VoiceState>;
  start(base: string, token: string, user: string, expires: number): Promise<void>;
  stop(): Promise<void>; setMuted(value: boolean): Promise<void>;
  reset(): Promise<void>;
  recover(base: string, token: string, user: string): Promise<void>;
  refreshCredentials(base: string, token: string, user: string, expires: number): Promise<void>;
  addListener(name: 'onState', callback: (state: VoiceState) => void): { remove(): void };
};
export const voice = requireNativeModule<VoiceModule>('HereVoice');
export const VoiceGlow = requireNativeView<ViewProps & {active: boolean}>('HereVoice');
