// Development-only evidence without credentials, account ids or transcript content.
const state = {phase: 'idle', message: '', events: {} as Record<string, number>, peakLevel: 0, transitions: [] as {phase: string; at: number}[]};
if (__DEV__) Object.defineProperty(globalThis, '__hereVoiceDiagnostics', {configurable: true, get: () => JSON.parse(JSON.stringify(state))});
export const diagnostics = {
  event(type: unknown) { if (__DEV__ && typeof type === 'string') state.events[type] = (state.events[type] ?? 0)+1; },
  level(value: number) { if (__DEV__) state.peakLevel = Math.max(state.peakLevel,value); },
  state(phase: string, message: string) { if (!__DEV__) return; if (phase !== state.phase) {state.transitions.push({phase, at: Date.now()}); if(state.transitions.length>100) state.transitions.shift();} state.phase=phase; state.message=message; },
};
