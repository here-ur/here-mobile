import { diagnostics } from './diagnostics';
import { CryptoDigestAlgorithm, digestStringAsync, randomUUID } from 'expo-crypto';
import { PulseClock } from './core/clock';
import { VoiceRuntime } from './core/runtime';
import { createVoiceApi } from './adapters/api';
import { nativeHost, platformHost } from './adapters/host';
import { openVoiceStore } from './adapters/store';
import { WebRTCTransport } from './adapters/webrtc';

const clock = new PulseClock();
nativeHost.addListener('onPulse', clock.pulse);
export const voice = new VoiceRuntime({clock, uuid: randomUUID, sha256: value => digestStringAsync(CryptoDigestAlgorithm.SHA256, value), api: createVoiceApi(clock), host: platformHost, store: openVoiceStore,
  transport: handlers => new WebRTCTransport(clock, {...handlers, event: event => {diagnostics.event(event.type); handlers.event(event);}})});

if (__DEV__) {
  voice.addListener('onState', s => {
    diagnostics.state(s.phase,s.message);
    if (s.phase === 'speaking') diagnostics.output();
  });
  voice.onLevel(diagnostics.level);
}
