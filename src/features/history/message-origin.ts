// History v2 round-trips message UUIDs, including on upload retries and other devices.
// These UUIDv8 subtypes identify mobile messages. Older random UUIDs carry no origin.
const subtype = {text: '8e10', textStart: '8e11', voice: '8e20', voiceStart: '8e21'} as const;
export function historyMessageId(randomUuid: string, origin: keyof typeof subtype) {
  return randomUuid.slice(0, 14) + subtype[origin] + randomUuid.slice(18);
}

export function messageOrigin(id: string) {
  switch (id.slice(14, 18)) {
    case subtype.text: case subtype.textStart: return 'text';
    case subtype.voice: case subtype.voiceStart: return 'voice';
    default: return undefined;
  }
}
export function marksConversationStart(id: string) {
  const tag = id.slice(14, 18);
  return tag === subtype.textStart || tag === subtype.voiceStart;
}
