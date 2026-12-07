import { AppState, PermissionsAndroid, Platform } from 'react-native';
import { requireNativeModule } from 'expo';
import { checkAbort, type Batch, type PendingCall, type PlatformHost } from '../core/types';

type HostModule = {
  begin(): Promise<void>; beginCleanup(): Promise<void>; finish(): Promise<void>;
  requestMicrophone(): Promise<boolean>; armDeadline(seconds: number): void;
  setInputTracks(ids: string[], pcId: number): void; setOutputTrack(pcId: number, id: string): void;
  protectDatabase(path: string): Promise<void>;
  readLegacy(scope: string): Promise<{batches: Batch[]; pending?: PendingCall}>;
  finishLegacy(scope: string, callId: string): Promise<void>;
  addListener(name: 'onPulse', callback: () => void): {remove(): void};
  addListener(name: 'onStop', callback: (event: {reason: string}) => void): {remove(): void};
};
export const nativeHost = requireNativeModule<HostModule>('HereVoiceHost');
export const platformHost: PlatformHost = {
  async begin(signal) {
    if (AppState.currentState !== 'active') throw new Error('앱을 연 상태에서 대화를 시작해 주세요.');
    const allowed = Platform.OS === 'android'
      ? await PermissionsAndroid.request(PermissionsAndroid.PERMISSIONS.RECORD_AUDIO) === PermissionsAndroid.RESULTS.GRANTED
      : await nativeHost.requestMicrophone();
    checkAbort(signal);
    if (!allowed) throw new Error('설정에서 마이크 접근을 허용해 주세요.');
    if (Platform.OS === 'android' && Number(Platform.Version) >= 33) await PermissionsAndroid.request(PermissionsAndroid.PERMISSIONS.POST_NOTIFICATIONS);
    checkAbort(signal);
    if (AppState.currentState !== 'active') throw new Error('앱을 연 상태에서 다시 시작해 주세요.');
    await nativeHost.begin();
  },
  beginCleanup: () => nativeHost.beginCleanup(), finish: () => nativeHost.finish(),
  armDeadline: seconds => nativeHost.armDeadline(seconds),
  onStop(callback) { const sub = nativeHost.addListener('onStop', e => callback(e.reason)); return () => sub.remove(); },
};
