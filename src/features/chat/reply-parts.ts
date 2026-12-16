// Legacy replies put Markdown links in the body as well as a source footer.
// Leave stored messages untouched, including the originals used for sync.
export function displayedReply(content: string, question?: string) {
  if (!question || !content.includes('\n\n출처: ') || !content.includes('](https://')) return content;
  const footer = citationFooter(content);
  if (!footer?.body) return content;
  const body = footer.body.replace(/\[([^\]\n]+)\]\(https:\/\/[^\s)]+\)/g, '$1');
  return /출처|링크|문서|주소|url|근거|원문|어디|자료|source|link/i.test(question)
    ? body + content.slice(footer.body.length) : body;
}

// One saved assistant message can be shown in several beats. Never split a formatted block.
export function replyParts(content: string): string[] {
  if (/^[ \t]*(?:```|~~~|[-*•] |\d+[.)] |[>|#])/m.test(content)) return [content];
  const parts = content.split(/\n[ \t]*\n+/).filter(Boolean);
  const footer = parts.length > 1 && parts.at(-1)?.startsWith('출처: ') ? parts.pop() : undefined;
  if (parts.length === 1 && parts[0].length > 48 && !/https?:\/\/|\n/.test(parts[0])) {
    const sentences = parts[0].replace(/([.!?。！？])\s+(?=[가-힣A-Z0-9“‘])/gu, '$1\n').split('\n');
    const groups: string[] = [];
    let line = '';
    for (const sentence of sentences) {
      if (line.length >= 15 && line.length + sentence.length > 47 && groups.length < 2) {
        groups.push(line);
        line = '';
      }
      line += (line ? ' ' : '') + sentence;
    }
    parts.splice(0, 1, ...groups, line);
  }
  if (parts.length > 3) parts.splice(2, parts.length - 2, parts.slice(2).join('\n\n'));
  if (footer) parts[parts.length - 1] += '\n\n' + footer;
  return parts;
}

export function replySchedule(parts: string[]): number[] {
  let delay = 0;
  return parts.map(part => {
    const start = delay;
    delay += Math.min(1050, 440 + part.length * 12);
    return start;
  });
}

// Only the server's HTTPS citation format becomes interactive. Ordinary text stays selectable.
export function citationFooter(content: string) {
  const match = /(?:^|\n\n)출처: (.+)$/.exec(content);
  if (!match) return;
  const links = [];
  for (const item of match[1].split(' · ')) {
    const link = /^\[([^\]\n]+)\]\(<(https:\/\/[^<>\s]+)>\)$/.exec(item);
    if (!link) return;
    try {
      const url = new URL(link[2]);
      if (!url.hostname.includes('.') || url.username || url.password) return;
      links.push({title: link[1], url: url.href});
    } catch { return; }
  }
  return {body: content.slice(0, match.index), links};
}
