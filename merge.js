// インポートのマージ規則。値を受け取って値だけを返す（保存は db.js が行う）

import { toRows } from './day.js';
import { migrateFile } from './migrations.js';
import { stripBodyweightNote } from './training.js';

// 表記ゆれ（前後の空白・全角半角・大文字小文字）を同じ名前として扱う
export const normalizeName = (name) => name.normalize('NFKC').trim().toLowerCase();

// 日付は UTC の日で数える。時差や夏時間で日がずれず、文字列にもそのまま戻せる
const dayNumber = (date) => Date.parse(`${date}T00:00:00Z`) / 86400000;
const addDays = (date, days) => new Date((dayNumber(date) + days) * 86400000).toISOString().slice(0, 10);
// 月曜を 0 とした曜日
export const mondayIndex = (date) => (new Date(`${date}T00:00:00Z`).getUTCDay() + 6) % 7;

// big3-tracker の計画は種目 id が plan- で始まる
const isPlan = (data) => Array.isArray(data.exercises)
  && data.exercises.length > 0
  && data.exercises.every((row) => typeof row.id === 'string' && row.id.startsWith('plan-'));

// 計画の日を7日周期で day1, day2 にまとめる。weekday は元の日付の曜日（月=0）
export function planDays(days) {
  if (days.length === 0) return [];
  const start = days.map((day) => day.date).sort()[0];
  const groups = new Map();
  for (const day of days) {
    const index = ((dayNumber(day.date) - dayNumber(start)) % 7 + 7) % 7;
    const group = groups.get(index) ?? { index, days: 0, sets: 0 };
    group.days += 1;
    group.sets += toRows([day]).length;
    groups.set(index, group);
  }
  return [...groups.values()]
    .sort((a, b) => a.index - b.index)
    .map((group) => ({ ...group, weekday: (mondayIndex(start) + group.index) % 7 }));
}

// 計画の day ごとに曜日を置き直す。1つ目の day を基準に、選んだ順で週の中へ並べる
// weekdays は day index を添字にした曜日（月=0）
export function shiftPlanDays(days, weekdays) {
  if (days.length === 0) return [];
  const start = days.map((day) => day.date).sort()[0];
  const startIndex = mondayIndex(start);
  const anchor = weekdays[0] ?? startIndex;
  // 1つ目の day は元の開始日以降で、選んだ曜日が最初に来る日に置く
  const anchorDate = addDays(start, (anchor - startIndex + 7) % 7);
  return days.map((day) => {
    const offset = dayNumber(day.date) - dayNumber(start);
    const index = ((offset % 7) + 7) % 7;
    const week = Math.floor(offset / 7);
    const target = weekdays[index] ?? (startIndex + index) % 7;
    return { ...day, date: addDays(anchorDate, week * 7 + ((target - anchor + 7) % 7)) };
  });
}

// ファイルやクリップボードの JSON をインポート用の形にする。形が違えば理由を投げる
export function parseImport(text) {
  let data;
  try {
    data = JSON.parse(text);
  } catch {
    throw new Error('JSON として読めません');
  }
  // 古い版のファイルは連鎖で最新の形に上げる（docs/migration.md）
  const file = migrateFile(data);
  // 画面とマージは行で扱うので、日を開いて渡す
  const workoutSets = toRows(file.workoutDays);
  // 計画は取り込み前に曜日を選べるようにする
  return isPlan(data) ? { ...file, workoutSets, plan: planDays(file.workoutDays) } : { ...file, workoutSets };
}

export const exerciseKey = (row) => normalizeName(row.name);
export const metricDefKey = (row) => [normalizeName(row.name), row.unit].join('\u0000');
export const metricLogKey = (row) => [row.date, row.metricDefId].join('\u0000');

// セットの同一性。メモは体重の自動注記を外してから比べる（端末ごとに体重が違っても同じセット）
export function setKey(row) {
  return [
    row.date,
    row.exerciseId,
    row.weight,
    row.reps,
    row.bodyweight ? 'bodyweight' : '',
    stripBodyweightNote(row.memo),
  ].join('\u0000');
}

function countBy(rows, keyOf) {
  const counts = new Map();
  for (const row of rows) {
    const key = keyOf(row);
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  return counts;
}

// 同じ id は後の行で上書きし、id が違っても同じ内容の行は件数の多い方に揃える
// 同日 80kg×5 の3セットは3セットのまま、インポートが4セットなら1セットだけ足す
export function mergeRows(localRows, importRows, keyOf) {
  // id が同じ行はこの時点でインポート側に置き換える（増えない）
  const merged = new Map(localRows.map((row) => [row.id, row]));
  for (const row of importRows) if (merged.has(row.id)) merged.set(row.id, row);

  const lacking = countBy(importRows, keyOf);
  const kept = countBy(merged.values(), keyOf);
  for (const [key, count] of lacking) lacking.set(key, count - (kept.get(key) ?? 0));

  const localIds = new Set(localRows.map((row) => row.id));
  const picked = new Set(importRows.filter((row) => localIds.has(row.id)).map((row) => row.id));
  for (const row of importRows) {
    if (picked.has(row.id)) continue;
    const left = lacking.get(keyOf(row)) ?? 0;
    if (left <= 0) continue;
    lacking.set(keyOf(row), left - 1);
    picked.add(row.id);
  }

  const write = importRows.filter((row) => picked.has(row.id));
  const updated = write.filter((row) => localIds.has(row.id)).length;
  return { write, added: write.length - updated, updated, skipped: importRows.length - write.length };
}

// 名前（指標は名前＋単位）が同じなら同じものとみなし、インポート側の id を手元の id に読み替える
export function alignRows(localRows, importRows, keyOf) {
  const byKey = new Map(localRows.map((row) => [keyOf(row), row]));
  const idMap = new Map();
  const add = [];
  for (const row of importRows) {
    const same = byKey.get(keyOf(row));
    if (same) {
      idMap.set(row.id, same.id);
      continue;
    }
    byKey.set(keyOf(row), row);
    idMap.set(row.id, row.id);
    add.push(row);
  }
  return { idMap, add };
}

// 参照側の id を読み替える。手元にもインポートにも無い id はそのまま残す
export function remapIds(rows, field, idMap) {
  return rows.map((row) => {
    const id = idMap.get(row[field]);
    return id === undefined || id === row[field] ? row : { ...row, [field]: id };
  });
}

// 手元のデータにインポートを重ねる。書き込む行と、書き込みの内訳を返す
export function planMerge(local, imported) {
  const exercises = alignRows(local.exercises, imported.exercises, exerciseKey);
  const metricDefs = alignRows(local.metricDefs, imported.metricDefs, metricDefKey);
  const workoutSets = mergeRows(
    local.workoutSets,
    remapIds(imported.workoutSets, 'exerciseId', exercises.idMap),
    setKey,
  );
  const metricLogs = mergeRows(
    local.metricLogs,
    remapIds(imported.metricLogs, 'metricDefId', metricDefs.idMap),
    metricLogKey,
  );
  return {
    write: {
      exercises: exercises.add,
      metricDefs: metricDefs.add,
      workoutSets: workoutSets.write,
      metricLogs: metricLogs.write,
    },
    counts: {
      exercises: { added: exercises.add.length },
      metricDefs: { added: metricDefs.add.length },
      workoutSets: { added: workoutSets.added, updated: workoutSets.updated, skipped: workoutSets.skipped },
      metricLogs: { added: metricLogs.added, updated: metricLogs.updated, skipped: metricLogs.skipped },
    },
  };
}
