import { abortError, type Clock } from './types.ts';

/** One scheduler for both platforms. Native audio-service pulses drive it in background;
 * foreground JS timers are a fallback, never a second execution of the same job. */
export class PulseClock implements Clock {
  private jobs = new Set<{due: number; interval: number; callback: () => void}>();
  private timer: ReturnType<typeof setTimeout> | undefined;
  now = () => performance.now();
  pulse = () => {
    const now = this.now();
    for (const job of [...this.jobs]) {
      if (!this.jobs.has(job) || job.due > now) continue;
      if (job.interval) job.due = now + job.interval; else this.jobs.delete(job);
      job.callback();
    }
    this.arm();
  };
  private arm() {
    clearTimeout(this.timer);
    if (!this.jobs.size) return;
    const next = Math.min(...[...this.jobs].map(job => job.due));
    this.timer = setTimeout(this.pulse, Math.max(1, next - this.now()));
  }
  private schedule(ms: number, interval: number, callback: () => void) {
    const job = {due: this.now() + ms, interval, callback}; this.jobs.add(job); this.arm();
    return () => { this.jobs.delete(job); this.arm(); };
  }
  after(ms: number, callback: () => void) { return this.schedule(ms, 0, callback); }
  every(ms: number, callback: () => void) { return this.schedule(ms, ms, callback); }
  sleep(ms: number, signal?: AbortSignal) {
    return new Promise<void>((resolve, reject) => {
      if (signal?.aborted) { reject(abortError()); return; }
      const cancel = this.after(ms, () => { signal?.removeEventListener('abort', abort); resolve(); });
      const abort = () => { cancel(); signal?.removeEventListener('abort', abort); reject(abortError()); };
      signal?.addEventListener('abort', abort, {once: true});
    });
  }
}
