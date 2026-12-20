import { getAll } from '../db.js';
import { el, option } from '../dom.js';
import { icon } from '../icons.js';
import { lastSelection, rememberSelection } from '../prefs.js';
import { estimate1RM, loadOf, mostTrainedExercise, sortByTrainingDays, sortParts } from '../training.js';

export const view = { id: 'chart', label: 'グラフ', mount };

const CHART_HEIGHT = 160;
const RANGES = [
  { value: '30', label: '直近30日', days: 30 },
  { value: '90', label: '直近90日', days: 90 },
  { value: 'all', label: '全期間', days: 0 },
];

const CSS = `
.chart-card { display: grid; gap: 0.5rem; }
.chart-card h2 { margin: 0; }
.chart-box { position: relative; height: ${CHART_HEIGHT}px; cursor: zoom-in; }
.chart-box[hidden] { display: none; }
.chart-empty { margin: 0; color: var(--fg-soft); font-size: 0.875rem; }
.chart-zoom { position: fixed; left: 0; top: 0; width: 100%; height: 100%; z-index: 30; display: flex; flex-direction: column; gap: 0.5rem; padding: 0.75rem; background: var(--bg); overflow: hidden; }
.zoom-head { display: flex; align-items: center; justify-content: space-between; gap: 0.5rem; flex: none; min-width: 0; }
.zoom-head p { margin: 0; font-weight: 700; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.zoom-head .icon-btn { flex: none; }
.zoom-frame { position: relative; flex: 1; min-height: 0; min-width: 0; overflow: hidden; touch-action: none; cursor: grab; }
.zoom-hint { margin: 0; color: var(--fg-soft); font-size: 0.75rem; text-align: center; flex: none; }
`;

const pad2 = (value) => String(value).padStart(2, '0');

// canvas は CSS 変数を使えないので、色はパレットから読む
const cssVar = (name) => getComputedStyle(document.documentElement).getPropertyValue(name).trim();

function withAlpha(hex, alpha) {
  const n = parseInt(hex.slice(1), 16);
  return `rgba(${(n >> 16) & 255}, ${(n >> 8) & 255}, ${n & 255}, ${alpha})`;
}

// days 日前の日付。日付文字列同士の比較で期間を切るため、タイムゾーンに依存させない
function cutoffString(days) {
  const date = new Date();
  date.setDate(date.getDate() - (days - 1));
  return `${date.getFullYear()}-${pad2(date.getMonth() + 1)}-${pad2(date.getDate())}`;
}

function dateLabel(date) {
  return `${Number(date.slice(5, 7))}/${Number(date.slice(8, 10))}`;
}

function toPoints(map) {
  return [...map.entries()]
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    .map(([date, value]) => ({ date, value }));
}

function chartOptions(unit, kind) {
  const palette = { line: cssVar('--gb-orange'), grid: cssVar('--gb-bg2'), axis: cssVar('--gb-bg3'), text: cssVar('--gb-fg4') };
  const axisFont = { size: 10 };
  return {
    colors: palette,
    options: {
      responsive: true,
      maintainAspectRatio: false,
      animation: false, // 期間・種目を変えると点数が変わり、線が飛んで見えるため動かさない
      interaction: { mode: 'index', intersect: false },
      plugins: {
        legend: { display: false },
        tooltip: {
          backgroundColor: cssVar('--gb-fg1'),
          titleColor: cssVar('--gb-bg0'),
          bodyColor: cssVar('--gb-bg0'),
          padding: 8,
          displayColors: false,
          callbacks: { label: (item) => `${item.parsed.y.toFixed(1).replace(/\.0$/, '')} ${unit}` },
        },
      },
      scales: {
        x: {
          grid: { display: false },
          border: { color: palette.axis },
          ticks: { color: palette.text, maxTicksLimit: 5, font: axisFont },
        },
        y: {
          beginAtZero: kind === 'bar',
          grid: { color: palette.grid, drawTicks: false },
          border: { display: false },
          ticks: { color: palette.text, maxTicksLimit: 4, font: axisFont },
        },
      },
    },
  };
}

function buildSection(title, selectLabels) {
  const selects = selectLabels.map((label) => {
    const select = el('select', { class: 'chart-select' });
    return { label, select };
  });
  const canvas = el('canvas', {});
  const box = el('div', { class: 'chart-box' }, canvas);
  const message = el('p', { class: 'chart-empty' });
  const section = el('section', { class: 'chart-card' },
    el('h2', { text: title }),
    ...selects.map(({ label, select }) => el('label', {}, label, select)),
    message,
    box,
  );
  return { section, title, selects: selects.map((item) => item.select), canvas, box, message };
}

async function mount(container) {
  const style = document.createElement('style');
  style.textContent = CSS;
  container.append(style);

  const [exercises, sets, metricDefs, logs] = await Promise.all([
    getAll('exercise'),
    getAll('workoutSet'),
    getAll('metricDef'),
    getAll('metricLog'),
  ]);
  // 種目はトレーニングした日数が多い順。部位で絞ったときも同じ順で並ぶ
  const byDays = sortByTrainingDays(exercises, sets);
  metricDefs.sort((a, b) => a.name.localeCompare(b.name, 'ja'));

  const rangeSelect = el('select', { 'aria-label': '期間' },
    ...RANGES.map((range) => option(range.value, range.label)));
  const series = buildSection('種目の推移', ['部位', '種目', '表示']);
  const [partSelect, exerciseSelect, modeSelect] = series.selects;
  modeSelect.replaceChildren(option('rm', '推定1RM'), option('volume', 'ボリューム'));
  const metric = buildSection('指標の推移', ['指標']);
  const [metricSelect] = metric.selects;

  container.append(
    el('section', { class: 'chart-card' }, el('h2', { text: 'グラフ' }), el('label', {}, '期間', rangeSelect)),
    series.section,
    metric.section,
  );

  // 部位の選択肢は種目から作る（空の部位は除く）。並びは種目の順に引きずられない
  const parts = sortParts([...new Set(exercises.map((exercise) => exercise.bodyPart).filter(Boolean))]);

  // アーカイブ済みの種目も過去の記録を見るために残す
  const exercisesIn = (part) => byDays.filter((exercise) => !part || exercise.bodyPart === part);
  const exerciseOptions = (part) => exercisesIn(part)
    .map((exercise) => option(exercise.id, exercise.archived ? `${exercise.name}（アーカイブ）` : exercise.name));

  // 部位を変えたら種目の選択肢を作り直す。前回選んだ種目（その部位にあれば）か、
  // その部位でもっとも多くの日に行っている種目に切り替える
  function selectPart(part, preferredId) {
    exerciseSelect.replaceChildren(...exerciseOptions(part));
    const list = exercisesIn(part);
    exerciseSelect.value = list.some((exercise) => exercise.id === preferredId)
      ? preferredId
      : mostTrainedExercise(list, sets);
  }

  // 画面を開き直しても、前回見ていた部位と種目に戻す（無ければ既定に任せる）
  const selected = lastSelection('chart');
  partSelect.replaceChildren(option('', 'すべての部位'), ...parts.map((part) => option(part, part)));
  partSelect.value = parts.includes(selected.part) ? selected.part : '';
  selectPart(partSelect.value, selected.exerciseId);
  metricSelect.replaceChildren(...metricDefs.map((def) => option(def.id, def.name)));

  if (exercises.length === 0) {
    partSelect.disabled = true;
    exerciseSelect.disabled = true;
    series.message.textContent = '種目がありません';
  }
  if (metricDefs.length === 0) {
    metricSelect.disabled = true;
    metricSelect.parentElement.hidden = true;
    metric.message.textContent = '指標がありません';
  }

  // ライブラリが読めない（オフラインなど）ときは描画せずメッセージを出す
  const Chart = window.Chart;
  if (typeof Chart !== 'function') {
    for (const part of [series, metric]) {
      part.message.textContent = 'グラフを描画できませんでした';
      part.box.hidden = true;
    }
    // 描画できないときは絞り込みも効かないので、操作できないようにする
    for (const select of [rangeSelect, partSelect, exerciseSelect, modeSelect, metricSelect]) select.disabled = true;
    return;
  }

  Chart.defaults.font.family = 'system-ui, -apple-system, "Hiragino Sans", sans-serif';

  // タップで全画面に拡大。拡大は canvas を引き伸ばさず、表示する日付の範囲を狭める
  // （CSS で拡大すると軸の文字まで暈け、縦軸が読めなくなる）
  function openZoom(part) {
    const source = part.chart;
    if (!source) return;
    const closeButton = el('button', { type: 'button', class: 'icon-btn', 'aria-label': '閉じる', title: '閉じる' }, icon('close'));
    const canvas = el('canvas', {});
    const frame = el('div', { class: 'zoom-frame' }, canvas);
    const overlay = el('div', { class: 'chart-zoom', role: 'dialog', 'aria-label': `${part.title}を拡大` },
      el('div', { class: 'zoom-head' }, el('p', { text: part.title }), closeButton),
      frame,
      el('p', { class: 'zoom-hint', text: 'ピンチ / ホイールで時間軸を伸縮、ドラッグで移動、ダブルタップで戻す' }),
    );

    const { options } = chartOptions(part.meta.unit, part.meta.kind);
    const labels = [...source.data.labels];
    const values = [...source.data.datasets[0].data];
    const zoomChart = new Chart(canvas, {
      type: source.config.type,
      data: {
        labels: [...labels],
        datasets: [{ ...source.data.datasets[0], maxBarThickness: 40, data: [...values] }],
      },
      options,
    });

    // 表示する点の範囲。端数を持たせると、つまんだ指に滑らかに追従する
    const MIN_POINTS = 4;
    const last = labels.length - 1;
    const canZoom = last > MIN_POINTS;
    let lo = 0;
    let hi = last;
    const draw = () => {
      const start = Math.max(0, Math.floor(lo));
      const end = Math.min(last, Math.ceil(hi));
      zoomChart.data.labels = labels.slice(start, end + 1);
      zoomChart.data.datasets[0].data = values.slice(start, end + 1);
      zoomChart.update('none');
    };
    // 幅を保ったまま、全体からはみ出さない位置に寄せる
    const settle = () => {
      const width = Math.min(last, Math.max(MIN_POINTS, hi - lo));
      lo = Math.min(Math.max(0, lo), last - width);
      hi = lo + width;
    };
    // ratio（0〜1）の位置の日付を固定したまま、表示幅を factor 倍する
    const zoomAt = (factor, ratio) => {
      const r = Math.min(1, Math.max(0, ratio));
      const anchor = lo + r * (hi - lo);
      const width = Math.min(last, Math.max(MIN_POINTS, (hi - lo) * factor));
      lo = anchor - r * width;
      hi = lo + width;
      settle();
      draw();
    };
    const ratioOf = (clientX) => {
      const rect = frame.getBoundingClientRect();
      return (clientX - rect.left) / (rect.width || 1);
    };
    const panBy = (pixels) => {
      const rect = frame.getBoundingClientRect();
      const perPixel = (hi - lo) / (rect.width || 1);
      lo -= pixels * perPixel;
      hi -= pixels * perPixel;
      settle();
      draw();
    };

    const pointers = new Map();
    frame.addEventListener('pointerdown', (event) => {
      // すでに離れているポインタだと例外になるので、掴めなくても続行する
      try { frame.setPointerCapture(event.pointerId); } catch { /* 無視 */ }
      pointers.set(event.pointerId, { x: event.clientX, y: event.clientY });
    });
    frame.addEventListener('pointermove', (event) => {
      if (!canZoom || !pointers.has(event.pointerId)) return;
      const before = [...pointers.values()];
      pointers.set(event.pointerId, { x: event.clientX, y: event.clientY });
      const after = [...pointers.values()];
      if (after.length >= 2) {
        const distance = (list) => Math.hypot(list[0].x - list[1].x, list[0].y - list[1].y) || 1;
        // 指を広げる（距離が増える）ほど、見せる範囲は狭くなる
        zoomAt(distance(before) / distance(after), ratioOf((after[0].x + after[1].x) / 2));
        return;
      }
      panBy(event.clientX - before[0].x);
    });
    const release = (event) => { pointers.delete(event.pointerId); };
    frame.addEventListener('pointerup', release);
    frame.addEventListener('pointercancel', release);
    frame.addEventListener('wheel', (event) => {
      event.preventDefault();
      if (!canZoom) return;
      zoomAt(event.deltaY < 0 ? 1 / 1.15 : 1.15, ratioOf(event.clientX));
    }, { passive: false });
    frame.addEventListener('dblclick', () => {
      lo = 0;
      hi = last;
      draw();
    });

    // ピンチで画面を拡大している間は visual viewport に合わせ、
    // 固定配置のダイアログごと閉じるボタンを常に表示領域内に収める
    const viewport = window.visualViewport;
    const fitViewport = () => {
      if (!viewport) return;
      overlay.style.left = `${viewport.offsetLeft}px`;
      overlay.style.top = `${viewport.offsetTop}px`;
      overlay.style.width = `${viewport.width}px`;
      overlay.style.height = `${viewport.height}px`;
    };
    fitViewport();
    viewport?.addEventListener('resize', fitViewport);
    viewport?.addEventListener('scroll', fitViewport);

    const close = () => {
      document.removeEventListener('keydown', onKey);
      viewport?.removeEventListener('resize', fitViewport);
      viewport?.removeEventListener('scroll', fitViewport);
      document.body.style.overflow = '';
      zoomChart.destroy();
      overlay.remove();
    };
    const onKey = (event) => {
      if (event.key === 'Escape') close();
    };
    closeButton.addEventListener('click', close);
    document.addEventListener('keydown', onKey);
    document.body.style.overflow = 'hidden';
    document.body.append(overlay);
    fitViewport();
  }

  function update(part, points, { unit, kind, empty }) {
    if (!container.isConnected) return;
    if (points.length === 0) {
      part.message.textContent = empty;
      part.box.hidden = true;
      part.chart?.destroy();
      part.chart = null;
      return;
    }
    part.unit = unit;
    part.meta = { unit, kind };
    const { colors, options } = chartOptions(unit, kind);
    part.message.textContent = '';
    part.box.hidden = false;
    // 折れ線と棒を切り替えるときは chart を作り直す
    if (part.chart && part.kind !== kind) {
      part.chart.destroy();
      part.chart = null;
    }
    if (!part.chart) {
      part.chart = new Chart(part.canvas, {
        type: kind,
        data: { labels: [], datasets: [{ data: [], borderWidth: 2, pointRadius: 3, pointHoverRadius: 5, tension: 0.25 }] },
        options,
      });
      part.kind = kind;
    }
    const dataset = part.chart.data.datasets[0];
    dataset.data = points.map((point) => point.value);
    if (kind === 'bar') {
      dataset.backgroundColor = colors.line;
      dataset.borderColor = colors.line;
      dataset.borderWidth = 0;
      dataset.borderRadius = 3;
      dataset.maxBarThickness = 20;
    } else {
      dataset.borderColor = colors.line;
      dataset.backgroundColor = withAlpha(colors.line, 0.12);
      dataset.fill = true;
      dataset.pointBackgroundColor = colors.line;
      // 点が多いと線が潰れるので、60点を超えたら点はホバー/タップ時だけ出す
      dataset.pointRadius = points.length > 60 ? 0 : 3;
    }
    part.chart.data.labels = points.map((point) => dateLabel(point.date));
    part.chart.update();
  }

  function render() {
    const days = RANGES.find((range) => range.value === rangeSelect.value).days;
    const from = days ? cutoffString(days) : null;
    const inRange = (date) => !from || date >= from;

    if (exercises.length > 0) {
      const mode = modeSelect.value;
      const points = new Map();
      for (const set of sets) {
        if (set.exerciseId !== exerciseSelect.value || !inRange(set.date)) continue;
        // 体重の分からない自重セットは1RMを出せないのでグラフから外す（ボリュームは 0 として数える）
        if (mode === 'rm' && set.bodyweight && !Number.isFinite(set.bodyweightKg)) continue;
        const value = mode === 'rm'
          ? Math.max(points.get(set.date) ?? 0, estimate1RM(loadOf(set), set.reps))
          : (points.get(set.date) ?? 0) + loadOf(set) * set.reps;
        points.set(set.date, value);
      }
      update(series, toPoints(points), {
        unit: 'kg',
        kind: mode === 'rm' ? 'line' : 'bar',
        empty: '記録がありません',
      });
    }

    if (metricDefs.length > 0) {
      const def = metricDefs.find((item) => item.id === metricSelect.value);
      const latest = new Map();
      for (const log of logs) {
        if (log.metricDefId !== metricSelect.value || !inRange(log.date)) continue;
        latest.set(log.date, log.value);
      }
      update(metric, toPoints(latest), {
        unit: def?.unit === 'length' ? 'cm' : 'kg',
        kind: 'line',
        empty: '記録がありません',
      });
    }
  }

  partSelect.addEventListener('change', () => {
    selectPart(partSelect.value);
    rememberSelection('chart', { part: partSelect.value, exerciseId: exerciseSelect.value });
    render();
  });
  for (const select of [rangeSelect, modeSelect, metricSelect]) {
    select.addEventListener('change', render);
  }
  exerciseSelect.addEventListener('change', () => {
    rememberSelection('chart', { part: partSelect.value, exerciseId: exerciseSelect.value });
    render();
  });
  for (const part of [series, metric]) {
    part.canvas.addEventListener('click', () => openZoom(part));
  }

  render();
}
