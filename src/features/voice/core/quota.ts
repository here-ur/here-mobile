export type Period = {limit_seconds: number; used_seconds: number};
export type VoiceQuota = {day: Period; week: Period};

function isPeriod(value: unknown): value is Period {
  if (typeof value !== 'object' || !value) return false;
  const period = value as Partial<Period>;
  return Number.isFinite(period.limit_seconds) && Number.isFinite(period.used_seconds)
    && period.limit_seconds! > 0 && period.used_seconds! >= 0;
}

export function isVoiceQuota(value: unknown): value is VoiceQuota {
  return typeof value === 'object' && value !== null && 'day' in value && 'week' in value
    && isPeriod(value.day) && isPeriod(value.week);
}

export function secondsLeft(period: Period) {
  return Math.max(0, Math.floor(period.limit_seconds - period.used_seconds));
}
export function percentLeft(period: Period) {
  const left = secondsLeft(period);
  const percent = Math.floor(100 * left / period.limit_seconds);
  return left > 0 && percent === 0 ? '<1%' : percent + '%';
}
