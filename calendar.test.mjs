import assert from 'node:assert/strict';
import test from 'node:test';
import { calendarYears, dateKey, daysInMonth, monthOf, monthPrefix } from './calendar.js';

test('dateKey / monthPrefix は 0 起点の month を YYYY-MM にする', () => {
  assert.equal(monthPrefix(2026, 10), '2026-11');
  assert.equal(dateKey(2026, 10, 1), '2026-11-01');
  assert.equal(dateKey(2026, 0, 9), '2026-01-09');
});

test('daysInMonth は月の日数を返す（うるう年も見る）', () => {
  assert.equal(daysInMonth(2026, 10), 30);
  assert.equal(daysInMonth(2026, 0), 31);
  assert.equal(daysInMonth(2024, 1), 29);
  assert.equal(daysInMonth(2026, 1), 28);
});

test('monthOf は日付キーから年と 0 起点の月を返す', () => {
  assert.deepEqual(monthOf('2026-11-01'), { year: 2026, month: 10 });
});

test('calendarYears は記録のある年から表示中の年まで並べる', () => {
  const sets = [{ date: '2024-03-01' }];
  assert.deepEqual(calendarYears(sets, 2026, 2026), [2022, 2023, 2024, 2025, 2026]);
  assert.deepEqual(calendarYears(sets, 2026, 2027), [2022, 2023, 2024, 2025, 2026, 2027]);
  assert.deepEqual(calendarYears([], 2026, 2025), [2022, 2023, 2024, 2025, 2026]);
});
