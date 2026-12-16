import assert from 'node:assert/strict';
import test from 'node:test';
import { readDays, shift, sunday, topics } from '../src/features/report/week.ts';

test('report weeks start on Sunday across year boundaries', () => {
  assert.equal(sunday('2027-01-01'), '2026-12-27');
  assert.equal(shift('2026-12-27', 6), '2027-01-02');
});

test('report merges account mood choices, skips crisis topics and limits words to the selected range', () => {
  const base = { said: 1, replies: 1, crisis: false, words: { 산책: 1, 주말: 1 } };
  const days = [
    { ...base, date: '2026-12-01' },
    { ...base, date: '2026-12-06' },
    { ...base, date: '2026-12-07', words: { 산책: 1 } },
    { ...base, date: '2026-12-08', crisis: true },
    { ...base, date: '2026-12-09', said: 0 },
  ];
  const day = '2026-12-06';
  const choices = [
    { day, kind: 'mine', value: 'cozy' },
    { day, kind: 'ai', value: 'sunny' },
  ];
  const report = readDays({ days, choices });
  assert.equal(report.get(day)?.mine, 'cozy');
  assert.equal(report.get(day)?.ai, 'sunny');
  assert.equal(report.has('2026-12-09'), false);
  assert.deepEqual(topics(report, '2026-12-06', '2026-12-12'), [['산책', 2]]);
  assert.equal(readDays({ days, choices: [{ day, kind: 'mine', value: null }] }).get(day)?.mine, undefined);
});

test('a mood for a day without messages survives reload, can change and can be cleared', () => {
  const date = '2026-12-06';
  const reload = (value: string | null) => readDays({ days: [], choices: [{ kind: 'mine', day: date, value }] });
  assert.equal(reload('cozy').get(date)?.mine, 'cozy');
  assert.equal(reload('sunny').get(date)?.mine, 'sunny');
  assert.equal(reload('sunny').get(date)?.said, 0);
  assert.deepEqual(topics(reload('sunny'), date, date), []);
  assert.equal(reload(null).has(date), false);
});
