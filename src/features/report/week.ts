export const moods = {
  sunny: ['즐거움', '😊'],
  cozy: ['편안함', '😌'],
  cloudy: ['지침', '😮‍💨'],
  rain: ['속상함', '😢'],
  thunder: ['화남', '😠'],
  wind: ['정신없음', '😵‍💫'],
} as const;
export type Mood = keyof typeof moods;
export type Day = {
  date: string;
  said: number;
  replies: number;
  crisis: boolean;
  words: Record<string, number>;
  mine?: Mood;
  ai?: Mood;
};
export const weekdays = ['일', '월', '화', '수', '목', '금', '토'];
const isMood = (v: unknown): v is Mood => typeof v === 'string' && Object.hasOwn(moods, v);

export function emptyDay(date: string): Day {
  return {date, said: 0, replies: 0, crisis: false, words: {}};
}

export function readDays(data: { days: Day[]; choices: { kind: string; day: string; value: unknown }[] }) {
  if (!Array.isArray(data?.days) || !Array.isArray(data.choices)) throw Error('리포트를 읽지 못했어요.');
  const byDate = new Map<string, Day>();
  for (const d of data.days) {
    if (
      typeof d?.date !== 'string' ||
      !/^\d{4}-\d{2}-\d{2}$/.test(d.date) ||
      !Number.isSafeInteger(d.said) ||
      !Number.isSafeInteger(d.replies)
    )
      throw Error('날짜별 기록을 읽지 못했어요.');
    if (d.said > 0 || d.crisis) byDate.set(d.date, { ...d, words: d.words ?? {}, mine: undefined, ai: undefined });
  }
  for (const c of data.choices) {
    if ((c.kind !== 'mine' && c.kind !== 'ai') || !isMood(c.value)) continue;
    const day = byDate.get(c.day) ?? emptyDay(c.day);
    day[c.kind] = c.value;
    byDate.set(day.date, day);
  }
  return byDate;
}

// Account activity is grouped by Seoul dates on the server. Use UTC dates for calendar arithmetic.
export function seoulToday() {
  return new Date(Date.now() + 9 * 3600000).toISOString().slice(0, 10);
}
export function shift(date: string, days: number) {
  return new Date(Date.parse(date) + days * 86400000).toISOString().slice(0, 10);
}
export function sunday(date: string) {
  return shift(date, -new Date(date).getUTCDay());
}
export function shortDate(date: string) {
  return Number(date.slice(5, 7)) + '월 ' + Number(date.slice(8)) + '일';
}
export function topics(days: Map<string, Day>, from: string, to: string) {
  const counts = new Map<string, number>();
  for (const day of days.values()) {
    if (day.date < from || day.date > to || day.crisis) continue;
    for (const [word, n] of Object.entries(day.words)) {
      if (Number.isSafeInteger(n) && n > 0) counts.set(word, (counts.get(word) ?? 0) + n);
    }
  }
  return [...counts]
    .filter(([, n]) => n >= 2)
    .sort((a, b) => b[1] - a[1])
    .slice(0, 4);
}
