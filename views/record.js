import { getAll, put, putMany, remove } from '../db.js';
import { byId, el, iconButton, option, setStatus, setTable } from '../dom.js';
import {
  formatDate,
  dailyBest1RMs,
  dailyVolumes,
  groupSets,
  groupStats,
  groupTitle,
  latestBodyweight,
  memoWithBodyweight,
  mostTrainedExercise,
  partSummary,
  sortByTrainingDays,
  sortParts,
  sortSets,
  stripBodyweightNote,
  todayString,
  volumeOf,
  weightText,
} from '../training.js';
import { icon } from '../icons.js';
import { mountRmChart, mountVolumeChart } from '../charting.js';
import { clearRecordDraft, lastSelection, loadRecordDraft, recordDraftHasInput, rememberSelection, saveRecordDraft } from '../prefs.js';
import { buildCalendarGrid, buildCalendarNav, calendarYears, monthOf } from '../calendar.js';
import { insertAfter, moveItem, orderForSave, persistSetOrder } from './order.js';
// 並び順の設定キーは views/settings.js と共有する（prefs.js を介さない）
function newestFirst() {
  return localStorage.getItem('owa-set-order') === 'desc';
}

export const view = { id: 'record', label: '記録', mount };

const MEMO_MAX = 30;

let exercises = [];
// 既定の種目（記録した日がもっとも多い種目）を決めるための全記録
let allSets = [];
// 前回の画面で選んでいた（または記録した）種目。まだ選べるならこれを既定にする
let rememberedExerciseId = '';
// 編集中のセット id。null なら新規入力
let editingId = null;
// 編集中のセットの order。手動で並べ替えた行は編集しても位置を変えない
let editingOrder;
// 画面に出している表示順のグループ。↑↓はこの配列を動かす
let displayGroups = [];
// 保存と描き直しの間に続けて押されても、古い順序で上書きしない
let movingGroups = false;
// 編集開始や保存の待機中にコピーが入ったら、古い処理の続きを捨てるための番号
let formRevision = 0;
// 日付カレンダーに表示中の年月と開閉状態
let calendarYear = 0;
let calendarMonth = 0;
let calendarOpen = false;
// 記録フォームで選んでいる種目の推移プレビュー（1RM換算 / ボリューム）
let previewChart = null;
let previewMode = 'rm';

function setDate(date) {
  byId('set-date').value = date;
  byId('set-date-label').textContent = formatDate(date);
}

function closeCalendar() {
  calendarOpen = false;
  byId('set-calendar').hidden = true;
  byId('set-date-button').setAttribute('aria-expanded', 'false');
}

// 入力途中のフォームを下書きとして残す。中身が空なら下書きを消す
function currentDraft() {
  return {
    date: byId('set-date').value,
    part: byId('set-part').value,
    exerciseId: byId('set-exercise').value,
    bodyweight: byId('set-bodyweight').checked,
    weight: byId('set-weight').value,
    reps: byId('set-reps').value,
    memo: byId('set-memo').value,
    editingId,
  };
}

function persistDraft() {
  const draft = currentDraft();
  if (recordDraftHasInput(draft)) saveRecordDraft(draft);
  else clearRecordDraft();
}

function restoreDraft() {
  const draft = loadRecordDraft();
  if (!recordDraftHasInput(draft)) return;
  setDate(draft.date);
  const part = byId('set-part');
  part.value = [...part.options].some((item) => item.value === draft.part) ? draft.part : '';
  fillExerciseOptions(draft.exerciseId);
  const exercise = byId('set-exercise');
  if ([...exercise.options].some((item) => item.value === draft.exerciseId)) exercise.value = draft.exerciseId;
  byId('set-bodyweight').checked = draft.bodyweight;
  applyBodyweight();
  if (!draft.bodyweight) byId('set-weight').value = draft.weight;
  byId('set-reps').value = draft.reps;
  byId('set-memo').value = draft.memo;
  if (draft.editingId) {
    const editing = allSets.find((set) => set.id === draft.editingId);
    if (editing) {
      editingId = editing.id;
      editingOrder = editing.order;
      byId('set-submit').textContent = '更新';
      byId('set-cancel').hidden = false;
    }
  }
}

function renderCalendar() {
  const panel = byId('set-calendar');
  if (!panel) return;
  // 記録のある日は種目や部位の絞り込みに関係なく、すべてドットで示す
  const marked = new Set(allSets.map((set) => set.date));
  const years = calendarYears(allSets, new Date().getFullYear(), calendarYear);
  panel.replaceChildren(
    buildCalendarNav({
      year: calendarYear,
      month: calendarMonth,
      years,
      onPrev: () => shiftCalendarMonth(-1),
      onNext: () => shiftCalendarMonth(1),
      onYear: (year) => {
        calendarYear = year;
        renderCalendar();
      },
      onMonth: (month) => {
        calendarMonth = month;
        renderCalendar();
      },
      onToday: () => chooseDate(todayString()),
    }),
    buildCalendarGrid({
      year: calendarYear,
      month: calendarMonth,
      marked,
      selected: byId('set-date').value,
      onSelect: chooseDate,
    }),
  );
}

function shiftCalendarMonth(delta) {
  const moved = new Date(calendarYear, calendarMonth + delta, 1);
  calendarYear = moved.getFullYear();
  calendarMonth = moved.getMonth();
  renderCalendar();
}

function chooseDate(date) {
  setDate(date);
  closeCalendar();
  persistDraft();
  renderSets();
}

function toggleCalendar() {
  if (calendarOpen) {
    closeCalendar();
    return;
  }
  const { year, month } = monthOf(byId('set-date').value);
  calendarYear = year;
  calendarMonth = month;
  calendarOpen = true;
  byId('set-calendar').hidden = false;
  byId('set-date-button').setAttribute('aria-expanded', 'true');
  renderCalendar();
}

function buildForm() {
  return el('section', {},
    el('h2', { text: 'セットを記録' }),
    el('form', { id: 'set-form' },
      el('div', { class: 'date-field' },
        el('span', { class: 'date-field-label', text: '日付' }),
        el('input', { type: 'hidden', id: 'set-date' }),
        el('button', {
          type: 'button',
          id: 'set-date-button',
          class: 'cal-trigger',
          'aria-expanded': 'false',
          'aria-controls': 'set-calendar',
        },
        el('span', { id: 'set-date-label' }),
        icon('calendar')),
        el('div', { id: 'set-calendar', class: 'cal-panel', hidden: '' }),
      ),
      el('label', {}, '部位', el('select', { id: 'set-part' })),
      el('label', {}, '種目',
        el('div', { class: 'with-action' },
          el('select', { id: 'set-exercise', required: '' }),
          el('button', {
            type: 'button',
            id: 'exercise-history',
            class: 'icon-btn',
            'aria-label': 'この種目の履歴',
            title: 'この種目の履歴',
          }, icon('chart')),
        )),
      el('div', { id: 'set-preview', class: 'set-preview', hidden: '' }),
      el('label', {}, '重量 (kg)',
        el('input', { type: 'number', id: 'set-weight', min: '0', step: 'any', inputmode: 'decimal', required: '' })),
      el('label', { class: 'set-bodyweight' },
        el('input', { type: 'checkbox', id: 'set-bodyweight' }),
        '自重'),
      el('label', {}, '回数',
        el('input', { type: 'number', id: 'set-reps', min: '1', step: 'any', inputmode: 'numeric', required: '' })),
      el('label', {}, 'メモ', el('input', { type: 'text', id: 'set-memo', maxlength: String(MEMO_MAX) })),
      el('div', { class: 'form-actions' },
        el('button', { type: 'submit', id: 'set-submit', text: '保存' }),
        el('button', { type: 'button', id: 'set-cancel', text: 'キャンセル', hidden: '' }),
      ),
    ),
  );
}

const PREVIEW_MODES = [
  { id: 'rm', label: '1RM換算' },
  { id: 'volume', label: 'ボリューム' },
];

function renderExercisePreview() {
  const host = byId('set-preview');
  if (!host) return;
  const exerciseId = byId('set-exercise').value;
  previewChart?.destroy();
  previewChart = null;
  if (!exerciseId) {
    host.hidden = true;
    host.replaceChildren();
    return;
  }
  const name = exercises.find((exercise) => exercise.id === exerciseId)?.name ?? '種目';
  const sets = allSets.filter((set) => set.exerciseId === exerciseId);
  const mode = PREVIEW_MODES.find((item) => item.id === previewMode) ?? PREVIEW_MODES[0];
  const title = `${name} の${mode.label}の推移`;
  const points = mode.id === 'rm' ? dailyBest1RMs(sets) : dailyVolumes(sets);
  const modes = el('div', { class: 'set-preview-modes', role: 'group', 'aria-label': 'プレビューの表示' },
    ...PREVIEW_MODES.map((item) => el('button', {
      type: 'button',
      class: 'set-preview-mode',
      'data-preview-mode': item.id,
      'aria-pressed': String(item.id === mode.id),
      text: item.label,
      onclick: () => {
        if (previewMode === item.id) return;
        previewMode = item.id;
        renderExercisePreview();
        host.querySelector(`[data-preview-mode="${item.id}"]`)?.focus();
      },
    })),
  );
  host.hidden = false;
  host.replaceChildren(el('div', { class: 'set-preview-head' },
    el('h3', { class: 'set-preview-title', text: title }),
    modes,
  ));
  if (points.length === 0) {
    host.append(el('p', { class: 'set-preview-empty', text: '記録がありません' }));
    return;
  }
  if (typeof window.Chart !== 'function') {
    host.append(el('p', { class: 'set-preview-empty', text: 'グラフを描画できませんでした' }));
    return;
  }
  const canvas = el('canvas', { 'aria-label': title });
  host.append(el('div', { class: 'set-preview-box' }, canvas));
  previewChart = mode.id === 'rm' ? mountRmChart(canvas, points) : mountVolumeChart(canvas, points);
}

function buildList() {
  return el('section', {},
    // 画像ボタンは見出しの横に置く（浮いた1行を増やさない）
    el('h2', { class: 'sec-head' },
      el('span', { text: '記録' }),
      el('button', {
        type: 'button',
        id: 'image-btn',
        class: 'icon-btn',
        'aria-label': '画像を保存',
        title: '画像を保存',
      }, icon('camera'))),
    el('div', { id: 'set-list' }),
    el('p', { id: 'set-count' }),
  );
}

// アーカイブ済みでも、いま付いている種目は先頭に残して選べるようにする
function exerciseChoices(currentId) {
  const current = exercises.find((exercise) => exercise.id === currentId);
  const list = exercises.filter((exercise) => !exercise.archived && exercise.id !== currentId);
  return current ? [current, ...list] : [{ id: currentId, name: '不明な種目' }, ...list];
}

async function changeGroupExercise(sets, select) {
  const exerciseId = select.value;
  const exerciseName = select.selectedOptions[0]?.textContent ?? '';
  const count = sets.length;
  if (!exerciseId || exerciseId === sets[0].exerciseId) return;
  select.disabled = true;
  try {
    await putMany('workoutSet', sets.map((set) => ({ ...set, exerciseId })));
  } catch (error) {
    select.disabled = false;
    setStatus(`種目の変更に失敗しました: ${error.message}`, true);
    await renderSets();
    return;
  }
  await renderSets();
  setStatus(`${count} セットの種目を「${exerciseName}」に変更しました`);
}

function groupMoveButton(name, label, index, delta) {
  const button = iconButton(name, label, () => moveGroup(index, delta));
  button.disabled = index + delta < 0 || index + delta >= displayGroups.length;
  return button;
}

// 表示順のまま隣と入れ替え、その日のセットを保存順に直して描き直す
async function moveGroup(index, delta) {
  if (movingGroups) return;
  if (!moveItem(displayGroups, index, delta)) return;
  const ordered = orderForSave(displayGroups, newestFirst());
  movingGroups = true;
  try {
    await persistSetOrder(ordered);
    await renderSets();
  } finally {
    movingGroups = false;
  }
}

function moveButton(name, label, disabled, onClick) {
  const button = iconButton(name, label, onClick);
  button.disabled = disabled;
  return button;
}

function buildGroup(group, index) {
  const exerciseId = group.sets[0].exerciseId;
  // 見出しの種目名をこのセレクトで兼ねる（見えているのが種目名、変えれば種目変更）
  const select = el('select', {
    class: 'group-exercise-select',
    'aria-label': 'このグループの種目（変更もできます）',
    onchange: (event) => {
      changeGroupExercise(group.sets, event.target);
    },
  }, ...exerciseChoices(exerciseId).map(({ id, name }) => option(id, name)));
  select.value = exerciseId;

  return el('div', { class: 'group' },
    el('h3', {},
      // 名前・1RM・ボリュームは1行に固める。狭い画面では統計ごと折り返す
      el('div', { class: 'group-headline' },
        select,
        el('div', { class: 'group-stats' }, ...groupStats(group))),
      el('div', { class: 'group-tools' },
        el('div', { class: 'group-actions' },
          groupMoveButton('up', '上へ移動', index, -1),
          groupMoveButton('down', '下へ移動', index, 1),
        ))),
    setTable(group.sets, {
      extra: (set, index) => [el('div', { class: 'set-actions' },
        iconButton('pencil', '編集', () => startEditing(set)),
        iconButton('copy', 'コピー', () => copySet(set)),
        moveButton('up', '上へ移動', index === 0, () => moveSet(group, index, -1)),
        moveButton('down', '下へ移動', index === group.sets.length - 1, () => moveSet(group, index, 1)),
        iconButton('trash', '削除', async () => {
          await remove('workoutSet', set.id);
          await renderSets();
        }),
      )],
    }),
  );
}

// グループの中だけで隣と入れ替える。グループをまたぐ移動はしない
async function moveSet(group, index, delta) {
  if (!moveItem(group.sets, index, delta)) return;
  await persistSetOrder(orderForSave(displayGroups, newestFirst()));
  await renderSets();
}

async function renderSets() {
  const list = byId('set-list');
  if (!list) return;
  const date = byId('set-date').value;
  const all = await getAll('workoutSet');
  // 既定の種目は全記録から決めるので、保存のたびに数え直せるよう持っておく
  allSets = all;
  const sets = all.filter((set) => set.date === date);
  // 読み込み待ちの間に画面を離れていたら、消えた画面は触らない
  if (!list.isConnected) return;
  // 並び替えで order が変わっても、編集中のセットは最新の値を引き継ぐ
  if (editingId !== null) {
    const editing = sets.find((set) => set.id === editingId);
    if (editing) editingOrder = editing.order;
  }

  byId('set-count').textContent = sets.length
    ? `合計 ${sets.length} セット・ボリューム ${volumeOf(sets)} kg`
    : '合計 0 セット';
  const groups = groupSets(sets, exercises);
  if (newestFirst()) {
    groups.reverse();
    for (const group of groups) group.sets.reverse();
  }
  displayGroups = groups;
  list.replaceChildren(...groups.map((group, index) => buildGroup(group, index)));
  renderExercisePreview();
  // カレンダーを開いたままセットを増減したときも、記録のドットを追従させる
  if (calendarOpen) renderCalendar();
}

function buildExerciseTrend(group, date, historySets) {
  const exerciseId = group.sets[0].exerciseId;
  const past = dailyBest1RMs(historySets.filter((set) => set.exerciseId === exerciseId && set.date < date));
  const current = dailyBest1RMs(historySets.filter((set) => set.exerciseId === exerciseId && set.date === date))[0] ?? null;
  if (past.length === 0 && !current) return null;

  const legend = el('div', { class: 'export-chart-legend' });
  if (past.length > 0) legend.append(el('span', { class: 'is-past', text: '過去' }));
  if (current) legend.append(el('span', { class: 'is-current', text: '今回' }));
  const node = el('div', { class: 'export-chart' },
    el('div', { class: 'export-chart-head' },
      el('span', { class: 'export-chart-title', text: '1RM換算の推移' }),
      legend,
    ),
    el('div', { class: 'export-chart-box' }),
  );
  const box = node.lastElementChild;
  if (typeof window.Chart !== 'function') {
    box.append(el('p', { class: 'export-chart-empty', text: 'グラフを描画できませんでした' }));
    return { node, canvas: null };
  }
  const canvas = el('canvas', { 'aria-label': `${group.name} の1RM換算の推移` });
  box.append(canvas);
  return { node, canvas, past, current };
}

function buildExportCard(date, groups, historySets) {
  const card = el('div', { class: 'export-card' }, el('h2', { text: `トレーニング記録 ${date}` }));

  const parts = partSummary(groups);
  if (parts) card.append(el('p', { class: 'export-parts', text: `部位 ${parts}` }));

  const charts = [];
  const shown = new Set();
  let total = 0;
  for (const group of groups) {
    card.append(el('h3', {}, ...groupTitle(group)));
    const table = el('div', { class: 'export-table' }, setTable(group.sets, { head: '重量' }));
    const exerciseId = group.sets[0].exerciseId;
    let trend = null;
    if (!shown.has(exerciseId)) {
      shown.add(exerciseId);
      trend = buildExerciseTrend(group, date, historySets);
    }
    if (trend) {
      // セット内容の右に空きがあるので、グラフをそこへ並べて画像を縦長にしない
      card.append(el('div', { class: 'export-body' }, table, trend.node));
      if (trend.canvas) charts.push(trend);
    } else {
      card.append(table);
    }
    total += group.sets.length;
  }

  card.append(el('p', { text: `合計 ${total} セット・ボリューム ${volumeOf(groups.flatMap((group) => group.sets))} kg` }));
  return { card, charts };
}

function fillPartOptions() {
  const parts = sortParts([...new Set(exercises.filter((e) => !e.archived).map((e) => e.bodyPart).filter(Boolean))]);
  const select = byId('set-part');
  const previous = select.value;
  select.replaceChildren(option('', 'すべて'), ...parts.map((part) => option(part, part)));
  if (parts.includes(previous)) select.value = previous;
}

function fillExerciseOptions(exerciseId) {
  const part = byId('set-part').value;
  const previous = exerciseId ?? byId('set-exercise').value;
  const list = exercises.filter((e) => !e.archived && (!part || e.bodyPart === part));
  const current = exercises.find((e) => e.id === previous);
  // アーカイブ済みでも、編集中の種目は選択肢から消さない（部位を変えたときは除く）
  if (current && (!part || current.bodyPart === part) && !list.some((e) => e.id === previous)) {
    list.unshift(current);
  }
  byId('set-exercise').replaceChildren(...list.map((exercise) => option(exercise.id, exercise.name)));
  // 選んでいた種目が選べるときはそのまま。選べないときは、前回の種目か、
  // その部位でもっとも多くの日に行っている種目を既定にする
  if (list.some((exercise) => exercise.id === previous)) byId('set-exercise').value = previous;
  else if (list.some((exercise) => exercise.id === rememberedExerciseId)) byId('set-exercise').value = rememberedExerciseId;
  else byId('set-exercise').value = mostTrainedExercise(list, allSets);
}

async function reloadExercises() {
  [exercises, allSets] = await Promise.all([getAll('exercise'), getAll('workoutSet')]);
  // 種目セレクトはトレーニングした日数が多い順。まだ記録の無い種目は名前順で後ろ
  exercises = sortByTrainingDays(exercises, allSets);
  rememberedExerciseId = lastSelection('record').exerciseId ?? '';
  fillPartOptions();
  fillExerciseOptions();
}

async function startEditing(set) {
  const revision = ++formRevision;
  clearRecordDraft();
  editingId = set.id;
  editingOrder = set.order;
  setDate(set.date);
  if (calendarOpen) {
    const shown = monthOf(set.date);
    calendarYear = shown.year;
    calendarMonth = shown.month;
  }
  await renderSets();
  // 待っている間にコピーや別の編集が始まったら、こちらの続きは捨てる
  if (revision !== formRevision) return;
  byId('set-part').value = exercises.find((e) => e.id === set.exerciseId)?.bodyPart ?? '';
  fillExerciseOptions(set.exerciseId);
  renderExercisePreview();
  byId('set-bodyweight').checked = Boolean(set.bodyweight);
  applyBodyweight();
  if (!set.bodyweight) byId('set-weight').value = String(set.weight);
  byId('set-reps').value = String(set.reps);
  // 体重の注記は保存時に付け直すので、ユーザーのメモだけを見せる
  byId('set-memo').value = stripBodyweightNote(set.memo);
  byId('set-submit').textContent = '更新';
  byId('set-cancel').hidden = false;
  byId('set-form').scrollIntoView({ block: 'start', behavior: 'smooth' });
  (set.bodyweight ? byId('set-reps') : byId('set-weight')).focus();
}

// 自重のときは重量を入力させない（required も外す）
function applyBodyweight() {
  const bodyweight = byId('set-bodyweight').checked;
  const weight = byId('set-weight');
  weight.disabled = bodyweight;
  if (bodyweight) {
    weight.removeAttribute('required');
    weight.value = '';
  } else {
    weight.setAttribute('required', '');
  }
}

// 同じ日付・種目・重量・回数のセットを、その場でもう1行追加する
async function copySet(set) {
  const form = byId('set-form');
  const row = {
    date: set.date,
    exerciseId: set.exerciseId,
    weight: set.weight,
    reps: set.reps,
    memo: set.memo,
  };
  // 自重は体重の記録も引き継ぐ（無い行には足さない）
  if (set.bodyweight) {
    row.bodyweight = true;
    if (Number.isFinite(set.bodyweightKg)) row.bodyweightKg = set.bodyweightKg;
  }
  let copied;
  try {
    const saved = await put('workoutSet', row);
    // コピーはコピー元の直後にやったものとして並べる（同じ種目のグループを分けない）
    const daySets = sortSets((await getAll('workoutSet')).filter((item) => item.date === row.date));
    const ordered = insertAfter(daySets, set.id, saved);
    const rows = await persistSetOrder(ordered);
    copied = rows[ordered.indexOf(saved)] ?? saved;
  } catch (error) {
    setStatus(`コピーに失敗しました: ${error.message}`, true);
    return;
  }
  // 保存待ちの間に画面を離れていたら、消えた画面は触らない
  if (!form.isConnected) return;
  await renderSets();
  byId('set-list').querySelector(`[data-id="${CSS.escape(copied.id)}"]`)?.classList.add('is-saved');
  setStatus(`${weightText(set)}${set.bodyweight ? '' : ' kg'} × ${set.reps} 回をコピーしました`);
}

function stopEditing() {
  editingId = null;
  editingOrder = undefined;
  byId('set-submit').textContent = '保存';
  byId('set-cancel').hidden = true;
}

function clearFields(ids) {
  for (const id of ids) byId(id).value = '';
}

function wireEvents() {
  // 入力のたびに下書きを更新し、画面を離れても開き直せるようにする
  byId('set-form').addEventListener('input', persistDraft);
  byId('set-form').addEventListener('change', persistDraft);
  byId('set-form').addEventListener('submit', async (event) => {
    event.preventDefault();
    const date = byId('set-date').value;
    const exerciseId = byId('set-exercise').value;
    const bodyweight = byId('set-bodyweight').checked;
    const weight = bodyweight ? 0 : byId('set-weight').valueAsNumber;
    const reps = byId('set-reps').valueAsNumber;
    const typedMemo = byId('set-memo').value;
    // 後の await 中に編集が始まったかを、この番号で見分ける
    const revision = formRevision;
    const id = editingId ?? crypto.randomUUID();
    const updated = editingId !== null;
    const order = editingOrder;

    if (!date || !exerciseId) {
      setStatus('日付と種目を入力してください', true);
      return;
    }
    if (!bodyweight && (!Number.isFinite(weight) || weight <= 0)) {
      setStatus('重量は0より大きい数値で入力してください', true);
      return;
    }
    if (!Number.isFinite(reps) || reps <= 0) {
      setStatus('回数は0より大きい数値で入力してください', true);
      return;
    }

    // 自重は記録日までの直近30日の体重を、メモの注記と1RM換算に使う
    let bodyweightKg;
    if (bodyweight) {
      const [defs, logs] = await Promise.all([getAll('metricDef'), getAll('metricLog')]);
      const weightDefIds = defs.filter((def) => def.name === '体重' && def.unit === 'weight').map((def) => def.id);
      bodyweightKg = latestBodyweight(logs, weightDefIds, date);
    }
    const memo = memoWithBodyweight(typedMemo, bodyweightKg, MEMO_MAX);

    const row = { id, date, exerciseId, weight, reps, memo };
    if (bodyweight) {
      row.bodyweight = true;
      if (bodyweightKg !== undefined) row.bodyweightKg = bodyweightKg;
    }
    // 並びは order だけ。編集では元の位置を引き継ぎ、新しい行は末尾に足す
    if (updated && order !== undefined) row.order = order;
    const saved = await put('workoutSet', row);
    rememberSelection('record', { exerciseId });
    // 保存待ちの間にコピーされた入力を消さない
    if (revision === formRevision) {
      stopEditing();
      clearRecordDraft();
      // 同じ重量・同じ自重で続けて記録する導線を優先し、回数とメモだけ消す
      clearFields(['set-reps', 'set-memo']);
    }
    await renderSets();
    // 保存した行だけ、下から出す動きで示す
    byId('set-list').querySelector(`[data-id="${CSS.escape(saved.id)}"]`)?.classList.add('is-saved');
    setStatus(updated ? '更新しました' : '記録しました');
    // 重量は残っているので、そのまま回数を入れられるようにする
    byId('set-reps').focus();
  });

  byId('set-cancel').addEventListener('click', () => {
    stopEditing();
    clearRecordDraft();
    byId('set-bodyweight').checked = false;
    applyBodyweight();
    clearFields(['set-weight', 'set-reps', 'set-memo']);
    setStatus('編集をやめました');
  });

  byId('set-bodyweight').addEventListener('change', applyBodyweight);

  byId('set-date-button').addEventListener('click', toggleCalendar);
  byId('set-exercise').addEventListener('change', () => {
    // 種目が変わると前の種目の重量は意味を持たないので消す
    clearFields(['set-weight']);
    rememberSelection('record', { exerciseId: byId('set-exercise').value });
    renderExercisePreview();
  });
  byId('set-part').addEventListener('change', () => {
    // 部位の変更で種目が切り替わったときも重量を消す
    const previous = byId('set-exercise').value;
    fillExerciseOptions();
    if (byId('set-exercise').value !== previous) clearFields(['set-weight']);
    renderExercisePreview();
  });

  byId('exercise-history').addEventListener('click', () => {
    const exerciseId = byId('set-exercise').value;
    if (exerciseId) location.hash = `#/history?exercise=${exerciseId}`;
  });

  byId('image-btn').addEventListener('click', async () => {
    const date = byId('set-date').value;
    if (!date) {
      setStatus('日付を選んでください', true);
      return;
    }
    const all = await getAll('workoutSet');
    const sets = all.filter((set) => set.date === date);
    if (sets.length === 0) {
      setStatus('この日の記録がないため画像化できません', true);
      return;
    }
    if (typeof window.html2canvas !== 'function') {
      setStatus('画像化ライブラリを読み込めませんでした', true);
      return;
    }

    const { card, charts } = buildExportCard(date, groupSets(sets, exercises), all);
    document.body.append(card);
    const mounted = [];
    try {
      for (const trend of charts) mounted.push(mountRmChart(trend.canvas, trend.past, { current: trend.current }));
      // Chart.js がカード幅に合わせて描き終えてから画像化する
      await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
      const canvas = await window.html2canvas(card, { backgroundColor: getComputedStyle(document.documentElement).getPropertyValue('--bg').trim(), scale: 2 });
      const blob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/png'));
      const url = URL.createObjectURL(blob);
      const link = el('a', { href: url, download: `open-workout-memo-${date}.png` });
      document.body.append(link);
      link.click();
      link.remove();
      setTimeout(() => URL.revokeObjectURL(url), 0);
      setStatus('画像を保存しました');
    } catch (error) {
      setStatus(`画像の作成に失敗しました: ${error.message}`, true);
    } finally {
      for (const chart of mounted) chart.destroy();
      card.remove();
    }
  });
}

async function mount(container) {
  previewChart?.destroy();
  previewChart = null;
  container.append(buildForm(), buildList());
  // 画面を作り直したら編集状態も捨てる。前の画面の編集開始処理も無効にする
  stopEditing();
  formRevision++;
  const today = todayString();
  setDate(today);
  closeCalendar();
  byId('set-bodyweight').checked = false;
  applyBodyweight();
  await reloadExercises();
  restoreDraft();
  wireEvents();
  await renderSets();
}
