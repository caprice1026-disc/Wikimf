import assert from 'node:assert/strict';
import {
  achievementProgress,
  coveragePercent,
  isCalendarDate,
  libraryDate,
  activityDates,
  codeDeadline,
  dateTime,
  duration,
  localDate,
  periodQuery,
  readingDate,
  validTimezone,
  weekEndingOn,
  zonedMidnight,
} from '../src/format.ts';

assert.equal(codeDeadline('2027-01-01T15:05:34.009317+00:00'), '1月2日 00:05まで（日本時間）');
assert.equal(codeDeadline('2027-01-01T14:35:34.009317+00:00'), '1月1日 23:35まで（日本時間）');
assert.equal(zonedMidnight('2026-10-04', 'Asia/Tokyo'), '2026-10-03T15:00:00.000Z');
assert.deepEqual(activityDates('2026-03-08', '2026-03-08', 'America/New_York'), {
  from: '2026-03-08T05:00:00.000Z',
  to: '2026-03-09T04:00:00.000Z',
});
assert.ok(activityDates('2026-03-08', '2026-03-07', 'UTC').error);
assert.ok(activityDates('0001-01-01', '', 'Asia/Tokyo').error);
assert.ok(activityDates('', '9999-12-31', 'UTC').error);
const springStart = Date.parse(zonedMidnight('2026-03-08', 'America/New_York'));
const springEnd = Date.parse(zonedMidnight('2026-03-09', 'America/New_York'));
assert.equal(springEnd - springStart, 23 * 3_600_000, 'DST spring day is 23 hours');
const fallStart = Date.parse(zonedMidnight('2026-11-01', 'America/New_York'));
const fallEnd = Date.parse(zonedMidnight('2026-11-02', 'America/New_York'));
assert.equal(fallEnd - fallStart, 25 * 3_600_000, 'DST fall day is 25 hours');
const today = periodQuery('today', 'Asia/Tokyo', new Date('2026-10-03T16:00:00Z'));
assert.equal(today.get('from'), '2026-10-03T15:00:00.000Z');
assert.equal(today.get('to'), '2026-10-04T15:00:00.000Z');
assert.equal(periodQuery('all', 'UTC').has('from'), false);
assert.equal(validTimezone('Invalid/Zone', 'Asia/Tokyo'), 'Asia/Tokyo');
assert.equal(validTimezone('+09:00', 'Asia/Tokyo'), 'Asia/Tokyo');
assert.equal(validTimezone('asia/tokyo', 'UTC'), 'Asia/Tokyo');
assert.equal(zonedMidnight('0099-01-01', 'UTC'), '0099-01-01T00:00:00.000Z');
assert.ok(isCalendarDate('2024-02-29'));
for (const date of ['2026-02-30', '2026-02-29', '2026-02-00', '2026-3-1', '0000-01-01', '']) {
  assert.equal(isCalendarDate(date), false, date);
}
for (const [fraction, percent] of [
  [0, 0],
  [0.29, 29],
  [0.799, 79],
  [0.8, 80],
  [0.999, 99],
  [1, 100],
]) {
  assert.equal(coveragePercent(fraction), percent);
}
assert.equal(duration(0), '0分');
assert.equal(duration(1000), '1分未満');
assert.equal(duration(8 * 60000), '8分');
assert.equal(duration(60 * 60000), '1時間');
assert.equal(duration(69 * 60000), '1時間9分');
assert.equal(dateTime(undefined, 'UTC'), '記録なし');
const newYear = new Date('2026-12-31T15:05:00Z');
assert.equal(libraryDate('2026-12-31T14:57:00Z', 'Asia/Tokyo', newYear), '2026年12月31日');
assert.equal(libraryDate('2026-12-31T15:01:00Z', 'Asia/Tokyo', newYear), '1月1日');
assert.equal(libraryDate(null, 'UTC', newYear), '記録なし');
assert.equal(localDate(newYear, 'Asia/Tokyo'), '2027-01-01');
assert.equal(readingDate('2026-12-31T14:57:00Z', 'Asia/Tokyo', newYear), '昨日 23:57');
assert.equal(readingDate('2026-12-31T14:57:00Z', 'UTC', newYear), '今日 14:57');
assert.match(readingDate('2025-10-03T00:00:00Z', 'Asia/Tokyo', newYear), /2025年/);
assert.equal(readingDate('unknown', 'Asia/Tokyo', newYear), '日時不明');
const week = weekEndingOn(
  [
    { date: '2026-12-25', active_ms: 42000 },
    { date: '2026-12-31', active_ms: 180000 },
    { date: '2026-12-26', active_ms: 60500 },
  ],
  '2027-01-01'
);
assert.deepEqual(
  week.map((day) => day.active_ms),
  [60500, 0, 0, 0, 0, 180000, 0]
);
assert.equal(week.at(-1).date, '2027-01-01');
console.log('Dashboard date/time formatting checks: PASS (JST boundary and 23/25-hour DST days).');

const hour = (ms) => achievementProgress({ id: 'reading-hour', progress: ms, target: 3_600_000 });
assert.equal(hour(0).text, '0 / 60 分');
assert.equal(hour(1000).text, '<0.1 / 60 分');
assert.equal(hour(90_000).text, '1.5 / 60 分');
assert.equal(hour(3_599_999).text, '59.9 / 60 分');
assert.equal(hour(3_600_000).text, '60 / 60 分');
assert.equal(hour(47 * 60_000).remaining, 'あと13分');
assert.equal(hour(90_000).remaining, 'あと58.5分');
assert.equal(hour(3_599_999).remaining, 'あと1分未満');
assert.equal(hour(3_600_000).remaining, '');
assert.equal(achievementProgress({ id: 'footprints', progress: 7, target: 10 }).remaining, 'あと3記事');
assert.equal(
  achievementProgress({ id: 'two-languages', progress: 1, target: 2 }).remaining,
  'あと1言語'
);
assert.equal(hour(90_000).value, 1.5);
assert.equal(hour(90_000).target, 60);
assert.equal(achievementProgress({ id: 'footprints', progress: 2, target: 10 }).text, '2 / 10 記事');
assert.equal(achievementProgress({ id: 'two-languages', progress: 1, target: 2 }).text, '1 / 2 言語');
console.log('Achievement unit checks: PASS (minutes, goal boundary, article and language counts).');
