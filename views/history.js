import { getAll } from '../db.js';
import { el, option, setTable } from '../dom.js';
import { buildCalendarGrid, buildCalendarNav, calendarYears, dateKey, monthPrefix } from '../calendar.js';
import { chartOptions, dateLabel, withAlpha } from '../charting.js';
import { bestSet, dailyBest1RMs, exerciseKeptInPart, exercisesForPart, formatDate, groupSets, groupTitle, orderKey, rmText, setSummary, sortByTrainingDays, sortParts, todayString, volumeOf } from '../training.js';

export const view = { id: 'history', label: '履歴', mount };

const state = {
  year: 0,
  month: 0,
  selected: '',
  exerciseId: '',
  part: '',
  // 種目ごとモードの種目セレクトを絞る部位（部位ごとモードの state.part とは別に持つ）
  exPart: '',
  mode: 'calendar',
  // 種目ごと・部位ごとは直近この日数だけ描く（「もっと見る」で増やす）
  days: 30,
  sets: [],
  exercises: [],
};

const CSS = `
.hist-filter { margin-bottom: 0.75rem; }
.hist-mode { display: flex; align-items: center; gap: 0.5rem; margin-bottom: 0.75rem; }
.hist-mode-label { font-size: 0.875rem; }
.hist-summary { display: flex; flex-wrap: wrap; gap: 0.25rem 0.75rem; margin: 0 0 0.75rem; font-size: 0.875rem; opacity: 0.85; }
.hist-detail .group + .group { margin-top: 1rem; }
.hist-total { margin: 1rem 0 0; }
.hist-detail .group h4 { margin: 0.5rem 0 0.25rem; font-size: 0.9rem; }
.hist-empty { margin: 0; opacity: 0.7; }
.hist-more { margin: 1rem 0 0; padding: 0.5rem 0.75rem; font-size: 0.875rem; }
.hist-chart { margin: 0 0 1rem; padding: 0.5rem 0.6rem; background: var(--gb-bg0-hard); border: 1px solid var(--border); border-radius: 8px; }
.hist-chart h3 { margin: 0 0 0.25rem; color: var(--fg-soft); font-size: 0.75rem; font-weight: 400; }
.hist-chart-box { position: relative; height: 120px; }
.hist-chart-empty { margin: 0; color: var(--fg-soft); font-size: 0.8rem; }
`;

let grid;
let filter;
let filterLabel;
let partLabel;
let partSelect;
let exPartLabel;
let exPartSelect;
let navRow;
let modeSelect;
let detailSection;
let rmChart = null;

async function load() {
  const [sets, exercises] = await Promise.all([getAll('workoutSet'), getAll('exercise')]);
  state.sets = sets;
  // 種目セレクトはトレーニングした日数が多い順（部位で絞っても同じ順）
  state.exercises = sortByTrainingDays(exercises, sets);
}

function matchesFilter(set) {
  return !state.exerciseId || set.exerciseId === state.exerciseId;
}

function monthSets() {
  const prefix = monthPrefix(state.year, state.month);
  return state.sets.filter((set) => set.date.startsWith(prefix) && matchesFilter(set));
}

function daySets() {
  return state.sets.filter((set) => set.date === state.selected && matchesFilter(set));
}

function buildDetail() {
  const sets = daySets();
  const section = el('section', { class: 'hist-detail' }, el('h2', { text: `${formatDate(state.selected)} の記録` }));

  if (sets.length === 0) {
    section.append(el('p', { class: 'hist-empty', text: '記録なし' }));
    return section;
  }

  // 種目で絞っても split が再結合されないよう、日全体でグループを作ってから絞る
  const dayAll = state.sets.filter((set) => set.date === state.selected);
  const groups = groupSets(dayAll, state.exercises)
    .filter((group) => !state.exerciseId || group.sets[0].exerciseId === state.exerciseId);

  // 記録画面と同じ構造にして見た目を揃える
  for (const group of groups) {
    section.append(el('div', { class: 'group' },
      el('h3', {}, ...groupTitle(group)),
      setTable(group.sets),
    ));
  }
  // 合計はセットの下に置く
  section.append(el('p', { class: 'hist-summary hist-total' },
    el('span', { text: `合計 ${sets.length} セット・ボリューム ${volumeOf(sets)} kg` }),
  ));
  return section;
}

// 日付の新しい順に state.days 日ぶんだけ返す
function recentDays(byDate) {
  return [...byDate].slice(0, state.days);
}

function appendMore(section, byDate) {
  const rest = byDate.size - state.days;
  if (rest <= 0) return;
  section.append(el('button', {
    type: 'button',
    class: 'hist-more',
    text: `もっと見る（残り ${rest} 日）`,
    onclick: () => {
      state.days += 30;
      render();
    },
  }));
}

// 選んだ種目のセットを日付の新しい順に、split の区切りを保ってまとめる
function buildExerciseHistory() {
  const name = state.exercises.find((exercise) => exercise.id === state.exerciseId)?.name ?? '種目';
  const all = [...state.sets]
    .sort((a, b) => b.date.localeCompare(a.date) || orderKey(a) - orderKey(b));

  const byDate = new Map();
  for (const set of all) {
    if (!byDate.has(set.date)) byDate.set(set.date, []);
    byDate.get(set.date).push(set);
  }

  // 種目で絞る前に日全体で run を作り、split を再結合しない
  const groupsByDate = new Map();
  for (const [date, list] of byDate) {
    const groups = groupSets(list, state.exercises)
      .filter((group) => group.sets[0].exerciseId === state.exerciseId);
    if (groups.length > 0) groupsByDate.set(date, groups);
  }

  const section = el('section', { class: 'hist-detail' }, el('h2', { text: `${name} の履歴` }));
  if (groupsByDate.size === 0) {
    section.append(el('p', { class: 'hist-empty', text: '記録なし' }));
    return { section, chart: null };
  }

  const sets = [...groupsByDate.values()].flatMap((groups) => groups.flatMap((group) => group.sets));
  const best = bestSet(sets);
  section.append(el('p', { class: 'hist-summary' },
    el('span', { text: `記録 ${groupsByDate.size} 日・合計 ${sets.length} セット` }),
    el('span', { text: `ベスト ${rmText(best)}` }),
  ));

  section.append(el('div', { class: 'hist-best' },
    el('h3', { class: 'hist-best-label', text: '1RM換算のベスト' }),
    el('p', { class: 'hist-best-row' },
      el('strong', { class: 'hist-best-set', text: setSummary(best) }),
      el('span', { class: 'hist-best-rm', text: rmText(best) }),
      el('span', { class: 'hist-best-date', text: formatDate(best.date) }),
    ),
  ));

  const rmPoints = dailyBest1RMs(sets);
  let rmCanvas = null;
  if (rmPoints.length > 0) {
    let content;
    if (typeof window.Chart === 'function') {
      rmCanvas = el('canvas', { 'aria-label': `${name} の 1RM換算の推移` });
      content = [el('div', { class: 'hist-chart-box' }, rmCanvas)];
    } else {
      content = [el('p', { class: 'hist-chart-empty', text: 'グラフを描画できませんでした' })];
    }
    section.append(el('div', { class: 'hist-chart' },
      el('h3', { text: '1RM換算の推移' }),
      ...content,
    ));
  }

  for (const [date, groups] of recentDays(groupsByDate)) {
    const list = groups.flatMap((group) => group.sets);
    section.append(el('div', { class: 'group' },
      el('h3', { text: `${formatDate(date)} ベスト ${rmText(bestSet(list))}・ボリューム ${volumeOf(list)} kg` }),
      ...groups.map((group) => setTable(group.sets)),
    ));
  }
  appendMore(section, groupsByDate);
  return {
    section,
    chart: rmCanvas ? { canvas: rmCanvas, points: rmPoints } : null,
  };
}

// 選んだ部位のセットを日付の新しい順に、日ごとに種目でまとめる
function buildPartHistory() {
  const all = [...state.sets].sort((a, b) => b.date.localeCompare(a.date));
  const byDate = new Map();
  for (const set of all) {
    if (!byDate.has(set.date)) byDate.set(set.date, []);
    byDate.get(set.date).push(set);
  }

  // 部位で絞る前に日ごとのグループ（split の境界）を作る
  const groupsByDate = new Map();
  for (const [date, list] of byDate) {
    const groups = groupSets(list, state.exercises)
      .filter((group) => !state.part || group.bodyPart === state.part);
    if (groups.length > 0) groupsByDate.set(date, groups);
  }

  const section = el('section', { class: 'hist-detail' },
    el('h2', { text: state.part ? `${state.part} の履歴` : 'すべての部位の履歴' }));
  if (groupsByDate.size === 0) {
    section.append(el('p', { class: 'hist-empty', text: '記録なし' }));
    return section;
  }

  const sets = [...groupsByDate.values()].flatMap((groups) => groups.flatMap((group) => group.sets));
  section.append(el('p', { class: 'hist-summary' },
    el('span', { text: `記録 ${groupsByDate.size} 日・合計 ${sets.length} セット` }),
    el('span', { text: `ボリューム ${volumeOf(sets)} kg` }),
  ));

  for (const [date, groups] of recentDays(groupsByDate)) {
    const list = groups.flatMap((group) => group.sets);
    section.append(el('div', { class: 'group' },
      el('h3', { text: `${formatDate(date)} 合計 ${list.length} セット・ボリューム ${volumeOf(list)} kg` }),
      ...groups.map((group) => el('div', {},
        el('h4', {}, ...groupTitle(group)),
        setTable(group.sets),
      )),
    ));
  }
  appendMore(section, groupsByDate);
  return section;
}

function render() {
  // 種目セレクトの選択肢は部位の絞り込みに追従させる
  filter.replaceChildren(option('', 'すべての種目'),
    ...exercisesForPart(state.exercises, state.exPart).map((exercise) => option(exercise.id, exercise.name)));
  filter.value = state.exerciseId;
  exPartSelect.value = state.exPart;
  exPartLabel.hidden = state.mode !== 'exercise';
  partSelect.value = state.part;
  modeSelect.value = state.mode;
  filterLabel.hidden = state.mode === 'part' || (state.mode === 'calendar' && state.exercises.length === 0);
  partLabel.hidden = state.mode !== 'part';

  const years = calendarYears(state.sets, new Date().getFullYear(), state.year);
  const nextNav = buildCalendarNav({
    year: state.year,
    month: state.month,
    years,
    onPrev: () => changeMonth(-1),
    onNext: () => changeMonth(1),
    onYear: changeYear,
    onMonth: changeMonthTo,
    onToday: goToday,
  });
  nextNav.hidden = state.mode !== 'calendar';
  navRow.replaceWith(nextNav);
  navRow = nextNav;

  const nextGrid = buildCalendarGrid({
    year: state.year,
    month: state.month,
    marked: new Set(monthSets().map((set) => set.date)),
    selected: state.selected,
    onSelect: (key) => {
      state.selected = key;
      render();
    },
  });
  nextGrid.hidden = state.mode !== 'calendar';
  grid.replaceWith(nextGrid);
  grid = nextGrid;

  let next;
  let chart = null;
  if (state.mode === 'exercise') {
    const history = buildExerciseHistory();
    next = history.section;
    chart = history.chart;
  } else if (state.mode === 'part') {
    next = buildPartHistory();
  } else {
    next = buildDetail();
  }
  rmChart?.destroy();
  rmChart = null;
  detailSection.replaceWith(next);
  detailSection = next;
  if (chart) rmChart = mountRmChart(chart.canvas, chart.points);
}

function mountRmChart(canvas, points) {
  const Chart = window.Chart;
  Chart.defaults.font.family = 'system-ui, -apple-system, "Hiragino Sans", sans-serif';
  const { colors, options } = chartOptions('kg', 'line');
  return new Chart(canvas, {
    type: 'line',
    data: {
      labels: points.map((point) => dateLabel(point.date)),
      datasets: [{
        data: points.map((point) => point.value),
        borderColor: colors.line,
        backgroundColor: withAlpha(colors.line, 0.12),
        fill: true,
        borderWidth: 2,
        pointBackgroundColor: colors.line,
        pointRadius: points.length > 60 ? 0 : 3,
        pointHoverRadius: 5,
        tension: 0.25,
      }],
    },
    options,
  });
}

async function changeMonth(delta) {
  const moved = new Date(state.year, state.month + delta, 1);
  state.year = moved.getFullYear();
  state.month = moved.getMonth();
  await load();
  // 月を移したら、その月が今日を含むなら今日、そうでなければ1日を選ぶ
  const today = todayString();
  state.selected = today.startsWith(monthPrefix(state.year, state.month))
    ? today
    : dateKey(state.year, state.month, 1);
  render();
}

async function changeYear(year) {
  state.year = year;
  const today = todayString();
  state.selected = today.startsWith(monthPrefix(state.year, state.month))
    ? today
    : dateKey(state.year, state.month, 1);
  render();
}

async function changeMonthTo(month) {
  state.month = month;
  await load();
  const today = todayString();
  state.selected = today.startsWith(monthPrefix(state.year, state.month))
    ? today
    : dateKey(state.year, state.month, 1);
  render();
}

function goToday() {
  const today = todayString();
  const [year, month] = today.split('-').map(Number);
  state.year = year;
  state.month = month - 1;
  state.selected = today;
  render();
}

async function mount(container) {
  const today = todayString();
  const [year, month] = today.split('-').map(Number);
  const params = new URLSearchParams(location.hash.split('?')[1] ?? '');
  Object.assign(state, {
    year,
    month: month - 1,
    selected: today,
    exerciseId: params.get('exercise') ?? '',
    part: params.get('part') ?? '',
    days: 30,
    mode: params.has('exercise') ? 'exercise' : params.has('part') ? 'part' : 'calendar',
    sets: [],
    exercises: [],
  });

  const style = el('style');
  style.textContent = CSS;
  container.append(style);

  await load();

  // URL で種目ごとモードに入ったとき、種目指定が無ければ先頭の種目を選んでおく
  if (state.mode === 'exercise' && !state.exerciseId) {
    state.exerciseId = state.exercises.find((exercise) => !exercise.archived)?.id ?? '';
  }

  navRow = el('div');
  grid = el('div');
  modeSelect = el('select', {
    'aria-label': '表示',
    onchange: (event) => {
      state.mode = event.target.value;
      // 種目ごとに入ったばかりで種目が未選択なら、先頭の種目を選んでおく
      if (state.mode === 'exercise' && !state.exerciseId) {
        state.exerciseId = state.exercises.find((exercise) => !exercise.archived)?.id ?? '';
      }
      state.days = 30;
      render();
    },
  }, option('calendar', 'カレンダー'), option('exercise', '種目ごと'), option('part', '部位ごと'));
  filter = el('select', {
    onchange: (event) => {
      state.exerciseId = event.target.value;
      state.days = 30;
      render();
    },
  }, option('', 'すべての種目'), ...state.exercises
    .filter((exercise) => !exercise.archived)
    .map((exercise) => option(exercise.id, exercise.name)));

  const parts = sortParts([...new Set(state.exercises.map((exercise) => exercise.bodyPart).filter(Boolean))]);
  partSelect = el('select', {
    'aria-label': '部位',
    onchange: (event) => {
      state.part = event.target.value;
      state.days = 30;
      render();
    },
  }, option('', 'すべての部位'), ...parts.map((part) => option(part, part)));

  // 種目ごとモード用の部位セレクト。変えたら種目の選択肢を絞り、選択中の種目がその部位に無ければ「すべての種目」に戻す
  exPartSelect = el('select', {
    'aria-label': '部位（種目の絞り込み）',
    onchange: (event) => {
      state.exPart = event.target.value;
      state.exerciseId = exerciseKeptInPart(state.exerciseId, state.exercises, state.exPart);
      state.days = 30;
      render();
    },
  }, option('', 'すべての部位'), ...parts.map((part) => option(part, part)));

  filterLabel = el('label', { class: 'hist-filter' }, '種目', filter);
  exPartLabel = el('label', { class: 'hist-filter' }, '部位', exPartSelect);
  partLabel = el('label', { class: 'hist-filter' }, '部位', partSelect);

  container.append(
    el('section', {},
      el('div', { class: 'hist-mode' },
        el('span', { class: 'hist-mode-label', text: '表示' }),
        modeSelect,
      ),
      navRow,
      filterLabel,
      exPartLabel,
      partLabel,
      grid,
    ),
  );

  detailSection = el('section');
  container.append(detailSection);
  render();
}
