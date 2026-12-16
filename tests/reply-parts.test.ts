import assert from 'node:assert/strict';
import test from 'node:test';
import { citationFooter, displayedReply, replyParts, replySchedule } from '../src/features/chat/reply-parts.ts';

test('짧은 한마디는 하나, 빈 줄로 구분된 말은 차례대로 나온다', () => {
  assert.deepEqual(replyParts('응, 그거야.'), ['응, 그거야.']);
  const parts = replyParts('첫마디야.\n\n그리고 하나 더.\n\n셋째.\n\n넷째.');
  assert.deepEqual(parts, ['첫마디야.', '그리고 하나 더.', '셋째.\n\n넷째.']);
  const [a,b,c] = replySchedule(parts);
  assert.equal(a, 0);
  assert.ok(b > a && c > b && c <= 2100);
});

test('한 문단으로 온 긴 답변은 문장이 끝날 때만 나누고 형식과 내용은 보존한다', () => {
  const text = '한 편을 작은 조각으로 나눠서 쓸 수 있어. 나중에 순서를 바꾸고 한 번에 원고로 내보내면 돼.';
  const parts = replyParts(text);
  assert.equal(parts.length, 2);
  assert.equal(parts.join(' '), text);
  for (const block of ['1. 준비\n\n2. 실행', '설명\n\n   ```js\nlet x = 1;\n\n```', '가'.repeat(130)]) {
    assert.deepEqual(replyParts(block), [block]);
  }
});

test('출처는 직전 말풍선에 유지하고 서버 형식의 HTTPS 링크만 연다', () => {
  const footer = '출처: [사용 안내](<https://example.com/guide>) · [가격](<https://example.com/price>)';
  const parts = replyParts('첫 얘기.\n\n공식 문서야.\n\n' + footer);
  assert.equal(parts.length, 2);
  assert.deepEqual(citationFooter(parts[1]), {body:'공식 문서야.',links:[
    {title:'사용 안내',url:'https://example.com/guide'}, {title:'가격',url:'https://example.com/price'},
  ]});
  assert.equal(citationFooter('출처: [테스트](<javascript:alert(1)>)'), undefined);
  assert.equal(citationFooter('출처: [가짜](<https://wrong.com@example.org/>)'), undefined);
});

test('기존 답변은 본문 링크 문법을 걷고 출처를 요청했던 경우에만 링크 목록을 유지한다', () => {
  const text = '여기 [안내](https://example.com/guide)가 있어.\n\n출처: [안내](<https://example.com/guide>)';
  assert.equal(displayedReply(text, '기능이 궁금해'), '여기 안내가 있어.');
  assert.ok(citationFooter(displayedReply(text, '링크도 알려줘')));
  assert.equal(displayedReply(text), text);
});
