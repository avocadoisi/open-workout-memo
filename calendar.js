// カレンダーは記録と履歴で共通。週の始まりは設定と同じキーを使う
import { el, iconButton, option } from './dom.js';
import { calendarWeekdays, firstDayOffset, formatDate, todayString } from './training.js';

export const WEEK_START_KEY = 'owa-week-start';

export function currentWeekStart() {
  return localStorage.getItem(WEEK_START_KEY) === 'sun' ? 'sun' : 'mon';
}

const pad = (n) => String(n).padStart(2, '0');
export const monthPrefix = (year, month) => `${year}-${pad(month + 1)}`;
export const dateKey = (year, month, day) => `${monthPrefix(year, month)}-${pad(day)}`;
export const daysInMonth = (year, month) => new Date(year, month + 1, 0).getDate();

export function monthOf(key) {
  const [year, month] = key.split('-').map(Number);
  return { year, month: month - 1 };
}

// 記録のある年を下限に、今年（表示中の年が未来ならそこまで）を上限にする。記録が無い年も5年分は出す
export function calendarYears(sets, currentYear, shownYear) {
  let earliest = currentYear - 4;
  for (const set of sets) earliest = Math.min(earliest, Number(set.date.slice(0, 4)));
  const years = [];
  for (let year = earliest; year <= Math.max(currentYear, shownYear); year += 1) years.push(year);
  return years;
}

// 年・月の移動と今日へ戻るボタン
export function buildCalendarNav({ year, month, years, onPrev, onNext, onYear, onMonth, onToday }) {
  const yearSelect = el('select', {
    class: 'cal-year',
    'aria-label': '年',
    onchange: (event) => onYear(Number(event.target.value)),
  }, ...years.map((value) => option(String(value), `${value}年`)));
  yearSelect.value = String(year);
  const monthSelect = el('select', {
    class: 'cal-month-select',
    'aria-label': '月',
    onchange: (event) => onMonth(Number(event.target.value)),
  }, ...Array.from({ length: 12 }, (_, value) => option(String(value), `${value + 1}月`)));
  monthSelect.value = String(month);
  return el('div', { class: 'cal-nav' },
    iconButton('left', '前月', onPrev),
    el('div', { class: 'cal-month' }, yearSelect, monthSelect),
    iconButton('right', '翌月', onNext),
    iconButton('calendar', '今日', onToday),
  );
}

// 記録のある日（marked）をドットで示すカレンダーのマス目
export function buildCalendarGrid({ year, month, marked, selected, onSelect }) {
  const start = currentWeekStart();
  const today = todayString();
  const grid = el('div', { class: 'cal-grid' });
  grid.append(...calendarWeekdays(start).map((weekday) => el('span', { class: 'cal-wd', text: weekday })));

  const offset = firstDayOffset(year, month, start);
  for (let i = 0; i < offset; i++) grid.append(el('span', { class: 'cal-blank' }));

  for (let day = 1; day <= daysInMonth(year, month); day++) {
    const key = dateKey(year, month, day);
    const classes = ['cal-day'];
    if (marked.has(key)) classes.push('has-record');
    if (key === today) classes.push('today');
    if (key === selected) classes.push('selected');
    const cell = el('button', {
      type: 'button',
      'aria-pressed': key === selected ? 'true' : 'false',
      'aria-label': formatDate(key),
      class: classes.join(' '),
      onclick: () => onSelect(key),
    }, el('span', { text: String(day) }));
    if (marked.has(key)) cell.append(el('span', { class: 'cal-dot' }));
    grid.append(cell);
  }
  return grid;
}
