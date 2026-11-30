import { getAll, put, exportAll, clearAll, mergeAll, replaceAll } from '../db.js';
import { normalizeName, parseImport, shiftPlanDays } from '../merge.js';
import { toRows } from '../day.js';
import { byId, el, iconButton, option, setStatus } from '../dom.js';
import { currentTitle } from '../prefs.js';
import { WEEKDAYS, partRank, todayString, unitLabel } from '../training.js';

export const view = { id: 'data', label: 'データ', mount };

let exercises = [];
let metricDefs = [];
// 読み込み待ちのインポート内容と、曜日を選んだあとの行
let pending = null;
let pendingLabel = '';
let importSets = [];
// 削除中に二度送信されないようにする
let clearing = false;

function finishImport() {
  pending = null;
  pendingLabel = '';
  importSets = [];
  byId('import-actions').hidden = true;
  byId('import-days').hidden = true;
  byId('import-days').replaceChildren();
  byId('import-summary').textContent = '';
  reloadAll();
}

function buildExerciseSection() {
  return el('section', {},
    el('h2', { text: '種目' }),
    el('form', { id: 'exercise-form' },
      el('label', {}, '名前', el('input', { type: 'text', id: 'exercise-name', maxlength: '50', required: '' })),
      el('label', {}, '部位', el('input', { type: 'text', id: 'exercise-part', maxlength: '50', required: '' })),
      el('button', { type: 'submit', text: '追加' }),
    ),
    el('ul', { id: 'exercise-list' }),
  );
}

function buildMetricSection() {
  return el('section', {},
    el('h2', { text: '指標' }),
    el('form', { id: 'metric-def-form' },
      el('label', {}, '指標名', el('input', { type: 'text', id: 'metric-name', maxlength: '50', required: '' })),
      el('label', {}, '単位', el('select', { id: 'metric-unit' },
        el('option', { value: 'weight', text: '重さ (kg)' }),
        el('option', { value: 'length', text: '長さ (cm)' }),
      )),
      el('button', { type: 'submit', text: '指標を追加' }),
    ),
    el('form', { id: 'metric-log-form' },
      el('label', {}, '指標', el('select', { id: 'metric-select' })),
      el('label', {}, '日付', el('input', { type: 'date', id: 'metric-date' })),
      el('label', {}, '値', el('input', { type: 'number', id: 'metric-value', step: '0.1', inputmode: 'decimal' })),
      el('button', { type: 'submit', text: '記録' }),
    ),
    el('ul', { id: 'metric-log-list' }),
  );
}

function buildDataSection() {
  return el('section', {},
    el('h2', { text: 'データ' }),
    el('div', { class: 'form-actions export-actions' },
      // 書き出しは記号から中身が読みにくいので、ここだけ文字で出す
      el('button', { type: 'button', id: 'export-btn', text: 'エクスポート' }),
      el('button', { type: 'button', id: 'import-clipboard', class: 'plain', text: 'クリップボードからインポート' }),
    ),
    el('label', {}, 'インポート',
      el('input', { type: 'file', id: 'import-file', accept: 'application/json,.json' })),
    el('div', { id: 'import-actions', hidden: '' },
      el('p', { id: 'import-summary', class: 'hint' }),
      el('div', { id: 'import-days', class: 'import-days', hidden: '' }),
      el('div', { class: 'form-actions' },
        el('button', { type: 'button', id: 'import-merge', text: 'マージ' }),
        el('button', { type: 'button', id: 'import-replace', class: 'danger', text: '全置換' }),
        el('button', { type: 'button', id: 'import-cancel', class: 'plain', text: 'やめる' }),
      ),
    ),
  );
}

// 消すのは取り戻せないので、消す対象の名前（タイトル）を打たせてから消す
function buildClearSection() {
  return el('section', { class: 'danger-zone' },
    el('h2', { text: '全削除' }),
    el('p', { class: 'hint', id: 'clear-hint' }),
    el('form', { id: 'clear-form' },
      el('label', {}, 'タイトル', el('input', {
        type: 'text',
        id: 'clear-confirm',
        autocomplete: 'off',
        autocapitalize: 'off',
        'aria-describedby': 'clear-hint',
      })),
      el('button', { type: 'submit', class: 'danger', text: 'すべて消す' }),
    ),
  );
}

// 種目を名前で追加するとき、表記ゆれを別の種目として増やさない
function hasSameName(list, name) {
  const target = normalizeName(name);
  return list.some((item) => normalizeName(item.name) === target);
}

// 名前と部位をその場で編集する。保存したら一覧を描き直す
function exerciseEditor(exercise) {
  const nameInput = el('input', { type: 'text', maxlength: '50', value: exercise.name, required: '', autocomplete: 'off' });
  const partInput = el('input', { type: 'text', maxlength: '50', value: exercise.bodyPart, required: '', autocomplete: 'off' });
  const form = el('form', { class: 'exercise-edit' },
    nameInput,
    partInput,
    el('div', { class: 'form-actions' },
      el('button', { type: 'submit', text: '保存' }),
      // やめるときは編集前の一覧に戻す
      el('button', { type: 'button', class: 'plain', text: 'やめる', onclick: () => reloadExercises() }),
    ),
  );
  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    const name = nameInput.value.trim();
    const bodyPart = partInput.value.trim();
    if (!name || !bodyPart) {
      setStatus('名前と部位を入力してください', true);
      return;
    }
    if (exercises.some((other) => other.id !== exercise.id && hasSameName([other], name))) {
      setStatus(`「${name}」はもう登録されています`, true);
      return;
    }
    await put('exercise', { ...exercise, name, bodyPart });
    await reloadExercises();
    setStatus('種目を変更しました');
  });
  return form;
}

async function reloadExercises() {
  exercises = await getAll('exercise');
  // 部位の並び（腕→肩→背中→胸→脚、自由入力は後ろ）を優先し、同じ部位の中では名前順
  exercises.sort((a, b) => partRank(a.bodyPart) - partRank(b.bodyPart) || a.name.localeCompare(b.name, 'ja'));

  // 種目は消さずアーカイブする（過去の記録はそのまま残す）
  byId('exercise-list').replaceChildren(...exercises.map((exercise) => {
    const label = el('span', { text: `${exercise.name}（${exercise.bodyPart}）` });
    const item = el('li', {}, label);
    item.append(iconButton('pencil', '名前と部位を変更', () => {
      item.replaceChildren(exerciseEditor(exercise));
    }));
    if (exercise.archived) {
      item.classList.add('archived');
      label.textContent += ' アーカイブ済み';
      item.append(iconButton('restore', '復活', async () => {
        await put('exercise', { ...exercise, archived: false });
        await reloadExercises();
        setStatus('種目を復活しました');
      }));
      return item;
    }

    item.append(iconButton('archive', 'アーカイブ', async () => {
      await put('exercise', { ...exercise, archived: true });
      await reloadExercises();
      setStatus('種目をアーカイブしました');
    }));
    return item;
  }));
}

async function reloadMetricDefs() {
  metricDefs = await getAll('metricDef');
  metricDefs.sort((a, b) => a.name.localeCompare(b.name, 'ja'));

  const select = byId('metric-select');
  const previous = select.value;
  select.replaceChildren(...metricDefs.map((def) => option(def.id, def.name)));
  if (metricDefs.some((def) => def.id === previous)) select.value = previous;
}

async function renderMetricLogs() {
  const date = byId('metric-date').value;
  const logs = (await getAll('metricLog')).filter((log) => log.date === date);
  const defs = new Map(metricDefs.map((def) => [def.id, def]));
  const list = byId('metric-log-list');

  if (logs.length === 0) {
    list.replaceChildren(el('li', { text: '記録なし' }));
    return;
  }

  list.replaceChildren(...logs.map((log) => {
    const def = defs.get(log.metricDefId);
    return el('li', {
      text: def ? `${def.name}: ${log.value} ${unitLabel(def.unit)}` : '不明な指標',
    });
  }));
}

function chosenWeekdays() {
  const weekdays = [];
  for (const select of byId('import-days').querySelectorAll('select')) {
    weekdays[Number(select.dataset.index)] = Number(select.value);
  }
  return weekdays;
}

function updateImportSummary() {
  const dates = importSets.map((row) => row.date).sort();
  const range = pending.plan?.length && dates.length ? `（${dates[0]}〜${dates[dates.length - 1]}）` : '';
  byId('import-summary').textContent =
    `${pendingLabel}: 種目 ${pending.exercises.length}・セット ${importSets.length}・指標 ${pending.metricDefs.length}・記録 ${pending.metricLogs.length}${range}`;
}

// 計画の day ごとに曜日を選ばせる。既定は計画の日付の曜日のまま
function renderImportDays() {
  const host = byId('import-days');
  if (!pending?.plan?.length) {
    host.hidden = true;
    host.replaceChildren();
    return;
  }
  host.replaceChildren(
    el('p', { class: 'hint', text: '計画の day ごとの曜日を選べます' }),
    ...pending.plan.map((group) => {
      const select = el('select', { 'data-index': String(group.index), 'aria-label': `day${group.index + 1} の曜日` },
        ...WEEKDAYS.map((label, index) => el('option', {
          value: String(index),
          text: label,
          ...(index === group.weekday ? { selected: '' } : {}),
        })),
      );
      select.addEventListener('change', () => {
        importSets = toRows(shiftPlanDays(pending.workoutDays, chosenWeekdays()));
        updateImportSummary();
      });
      return el('label', {}, `day${group.index + 1}`, select);
    }),
  );
  host.hidden = false;
}

function planWeekdayError() {
  const weekdays = chosenWeekdays().filter((value) => value !== undefined);
  return new Set(weekdays).size === weekdays.length ? '' : 'day ごとに違う曜日を選んでください';
}

// ファイルでもクリップボードでも、読み込んだ内容は同じ確認（マージ / 全置換）に進む
function showImport(data, label) {
  pending = data;
  pendingLabel = label;
  importSets = data.workoutSets;
  renderImportDays();
  updateImportSummary();
  byId('import-actions').hidden = false;
  setStatus(data.plan?.length ? '曜日を確かめて、マージか全置換かを選んでください' : 'マージか全置換かを選んでください');
}

async function reloadAll() {
  await reloadExercises();
  await reloadMetricDefs();
  await renderMetricLogs();
}

function wireEvents() {
  byId('exercise-form').addEventListener('submit', async (event) => {
    event.preventDefault();
    const name = byId('exercise-name').value.trim();
    const bodyPart = byId('exercise-part').value.trim();
    if (!name || !bodyPart) {
      setStatus('名前と部位を入力してください', true);
      return;
    }
    if (hasSameName(exercises, name)) {
      setStatus(`「${name}」はもう登録されています`, true);
      return;
    }
    await put('exercise', { id: crypto.randomUUID(), name, bodyPart, archived: false });
    byId('exercise-name').value = '';
    byId('exercise-part').value = '';
    await reloadExercises();
    setStatus('種目を追加しました');
  });

  byId('metric-def-form').addEventListener('submit', async (event) => {
    event.preventDefault();
    const name = byId('metric-name').value.trim();
    const unit = byId('metric-unit').value;
    if (!name) {
      setStatus('指標名を入力してください', true);
      return;
    }
    if (hasSameName(metricDefs, name)) {
      setStatus(`「${name}」はもう登録されています`, true);
      return;
    }
    await put('metricDef', { id: crypto.randomUUID(), name, unit });
    byId('metric-name').value = '';
    await reloadMetricDefs();
    await renderMetricLogs();
    setStatus('指標を追加しました');
  });

  byId('metric-log-form').addEventListener('submit', async (event) => {
    event.preventDefault();
    const metricDefId = byId('metric-select').value;
    const date = byId('metric-date').value;
    const value = byId('metric-value').valueAsNumber;
    if (!metricDefId || !date || !Number.isFinite(value)) {
      setStatus('指標・日付・値を入力してください', true);
      return;
    }
    if (value <= 0) {
      setStatus('0 より大きい値を入力してください', true);
      return;
    }
    // 同じ日の同じ指標は二重に作らず上書きする
    const sameDay = (await getAll('metricLog')).find((log) => log.date === date && log.metricDefId === metricDefId);
    await put('metricLog', { id: sameDay?.id ?? crypto.randomUUID(), date, metricDefId, value });
    byId('metric-value').value = '';
    await renderMetricLogs();
    setStatus(sameDay ? '同じ日の記録を上書きしました' : '指標を記録しました');
  });

  byId('metric-date').addEventListener('change', renderMetricLogs);

  byId('export-btn').addEventListener('click', async () => {
    const data = await exportAll();
    const url = URL.createObjectURL(new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' }));
    const link = el('a', { href: url, download: `open-workout-memo-${todayString()}.json` });
    document.body.append(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 0);
    setStatus('エクスポートしました');
  });

  byId('import-file').addEventListener('change', async (event) => {
    const file = event.target.files[0];
    event.target.value = ''; // 同じファイルを選び直せるようにする
    if (!file) return;

    try {
      showImport(parseImport(await file.text()), file.name);
    } catch (error) {
      setStatus(`インポートに失敗しました: ${error.message}`, true);
    }
  });

  // big3-tracker の計画など、クリップボードにコピーした JSON を取り込む
  byId('import-clipboard').addEventListener('click', async () => {
    let text;
    try {
      text = await navigator.clipboard.readText();
    } catch {
      setStatus('クリップボードを読めませんでした。ブラウザの許可を確認してください', true);
      return;
    }
    try {
      showImport(parseImport(text), 'クリップボード');
    } catch (error) {
      setStatus(`インポートに失敗しました: ${error.message}`, true);
    }
  });

  byId('import-merge').addEventListener('click', async () => {
    if (!pending) return;
    const error = planWeekdayError();
    if (error) {
      setStatus(error, true);
      return;
    }
    let counts;
    try {
      counts = await mergeAll({ ...pending, workoutSets: importSets });
    } catch (error) {
      setStatus(`インポートに失敗しました: ${error.message}`, true);
      return;
    }
    finishImport();
    // 同じ内容で捨てた行があれば分かるようにする
    const text = (list) => `追加 ${list.added}・更新 ${list.updated}・据え置き ${list.skipped}`;
    setStatus(`マージしました（セット ${text(counts.workoutSets)}、指標 ${text(counts.metricLogs)}）`);
  });

  byId('import-replace').addEventListener('click', async () => {
    if (!pending) return;
    const error = planWeekdayError();
    if (error) {
      setStatus(error, true);
      return;
    }
    if (!window.confirm(`いまのデータをすべて消して、${importSets.length} セットで置き換えます。元に戻せません。よろしいですか？`)) return;
    try {
      await replaceAll({ ...pending, workoutSets: importSets });
    } catch (error) {
      setStatus(`インポートに失敗しました: ${error.message}`, true);
      return;
    }
    finishImport();
    setStatus('全置換しました');
  });

  byId('import-cancel').addEventListener('click', () => {
    finishImport();
    setStatus('インポートをやめました');
  });

  // 打った文字がタイトルと一致したときだけ消す（全置換の window.confirm とは別の、強い確認）
  byId('clear-form').addEventListener('submit', async (event) => {
    event.preventDefault();
    // 日本語入力の変換確定 Enter は送信として扱わない（打ち終わる前の値で判定しない）
    if (event.isComposing || clearing) return;

    const input = byId('clear-confirm');
    const title = currentTitle();
    if (normalizeName(input.value) !== normalizeName(title)) {
      input.setAttribute('aria-invalid', 'true');
      input.focus();
      setStatus(`タイトルが違います。「${title}」と入力してください`, true);
      return;
    }
    input.removeAttribute('aria-invalid');

    clearing = true;
    try {
      await clearAll();
    } catch (error) {
      setStatus(`削除に失敗しました: ${error.message}`, true);
      return;
    } finally {
      clearing = false;
    }
    // 消す前に選んでいたインポートを、消したあとに流し込まないようにする
    finishImport();
    input.value = '';
    setStatus('すべてのデータを削除しました。開き直すと初期の種目と体重が入ります');
  });
}

// タイトルは設定で変わるので、画面を開くたびに今のタイトルで案内を組み直す
function renderClearHint() {
  byId('clear-hint').textContent =
    `いまのタイトル「${currentTitle()}」を入力すると、記録・種目・指標をすべて消します。元に戻せません。`;
}

async function mount(container) {
  container.append(buildExerciseSection(), buildMetricSection(), buildDataSection(), buildClearSection());
  byId('metric-date').value = todayString();
  renderClearHint();
  await reloadAll();
  wireEvents();
}
