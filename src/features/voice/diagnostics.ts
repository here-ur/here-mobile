// Development-only evidence without credentials, account ids or transcript content.
type ConnectionTiming = {connectedMs?:number; firstAudioMs?:number};
let tappedAt: number | undefined;
const state = {timing: {} as ConnectionTiming, phase: 'idle', message: '', events: {} as Record<string, number>, peakLevel: 0, transitions: [] as {phase: string; at: number}[]};
if (__DEV__) Object.defineProperty(globalThis, '__hereVoiceDiagnostics', {configurable: true, get: () => JSON.parse(JSON.stringify(state))});
export const diagnostics = {
  begin() {
    if (!__DEV__) return;
    tappedAt = performance.now();
    state.timing = {};
  },
  event(type: unknown) {
    if (!__DEV__ || typeof type !== 'string') return;
    state.events[type] = (state.events[type] ?? 0)+1;
    if (type === 'session.created' && tappedAt !== undefined) {
      state.timing.connectedMs ??= Math.round(performance.now() - tappedAt);
    }
  },
  // 'speaking' is based on inbound WebRTC audio, sampled every 100 ms.
  output() {
    if (__DEV__ && tappedAt !== undefined && state.timing.connectedMs !== undefined) {
      state.timing.firstAudioMs ??= Math.round(performance.now() - tappedAt);
    }
  },
  level(value: number) { if (__DEV__) state.peakLevel = Math.max(state.peakLevel,value); },
  state(phase: string, message: string) { if (!__DEV__) return; if (phase !== state.phase) {state.transitions.push({phase, at: Date.now()}); if(state.transitions.length>100) state.transitions.shift();} state.phase=phase; state.message=message; },
};
