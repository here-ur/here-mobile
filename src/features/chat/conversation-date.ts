export function startsLocalDay(at: number, previous?: number) {
  return previous === undefined || new Date(at).toDateString() !== new Date(previous).toDateString();
}

export function conversationDate(at: number, now = new Date()) {
  const date = new Date(at);
  const recent = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 6);
  const day = date.toLocaleDateString('ko-KR', date >= recent
    ? {weekday: 'long'}
    : {year: date.getFullYear() === now.getFullYear() ? undefined : 'numeric', month: 'long', day: 'numeric', weekday: 'short'});
  const time = date.toLocaleTimeString('ko-KR', {hour: 'numeric', minute: '2-digit', hour12: true});
  return {day, time};
}
