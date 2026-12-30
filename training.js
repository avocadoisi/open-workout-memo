// トレーニングの計算と表示用の書式。見出しの組み立てだけ DOM を触る

import { el } from './dom.js';

export const WEEKDAYS = ['月', '火', '水', '木', '金', '土', '日'];

// カレンダーの曜日行。start は週の始まり（'mon' 既定 / 'sun' 日曜はじまり）
export function calendarWeekdays(start) {
  return start === 'sun' ? [WEEKDAYS[WEEKDAYS.length - 1], ...WEEKDAYS.slice(0, -1)] : WEEKDAYS;
}

// 1日より前の空きマス数。month は 0 起点で new Date にそのまま渡す
export function firstDayOffset(year, month, start) {
  const weekday = new Date(year, month, 1).getDay(); // 0=日
  return start === 'sun' ? weekday : (weekday + 6) % 7;
}

export function todayString() {
  const now = new Date();
  const month = String(now.getMonth() + 1).padStart(2, '0');
  const day = String(now.getDate()).padStart(2, '0');
  return `${now.getFullYear()}-${month}-${day}`;
}

// 'YYYY-MM-DD' → 2026年10月30日(金)
export function formatDate(key) {
  const [year, month, day] = key.split('-').map(Number);
  const weekday = WEEKDAYS[(new Date(year, month - 1, day).getDay() + 6) % 7];
  return `${year}年${month}月${day}日(${weekday})`;
}

// 単位は重さ kg・長さ cm の2つだけ。保存もこの単位のまま（換算はしない）
export function unitLabel(unit) {
  return unit === 'length' ? 'cm' : 'kg';
}

// O'Conner 式（重量と回数から1RMを推定し、小数1桁に丸める）
// 1回なら挙げた重量がそのまま1RMなので推定しない（表示と同じ小数1桁には丸める）
// 入力の小数桁をそのまま整数にしてから計算する。2.55*10 が 25.4999… になるため
export function estimate1RM(weight, reps) {
  const scale = 10 ** (String(weight).split('.')[1] ?? '').length;
  if (reps === 1) return Math.round((Math.round(weight * scale) * 10) / scale) / 10;
  return Math.round((Math.round(weight * scale) * (40 + reps)) / (4 * scale)) / 10;
}

// 表示用の重量。常に小数1桁にし、整数部3桁分の幅は CSS で揃える（ゼロ埋めはしない）
export function formatWeight(value) {
  const decimals = (String(value).split('.')[1] ?? '').length;
  const scale = 10 ** decimals;
  const rounded = Math.round((Math.round(Number(value) * scale) * 10) / scale) / 10;
  return rounded.toFixed(1);
}

// 実際に挙げた負荷。自重は計測済みの体重を使い、無ければ 0（1RM・ボリュームは参考値）
export function loadOf(set) {
  if (!set.bodyweight) return set.weight;
  return Number.isFinite(set.bodyweightKg) ? set.bodyweightKg : 0;
}

// 重量の表示。自重は数値の代わりに「自重」
export function weightText(set) {
  return set.bodyweight ? '自重' : formatWeight(set.weight);
}

// 1RM の表示部品。値と注記を分け、数字だけ桁を揃えられるようにする
// 15回超・自重は O'Conner 式の誤差が大きいので参考値と添える
// 体重が分からない自重セットは 1RM を出さない
export function rmParts(set) {
  if (set.bodyweight && !Number.isFinite(set.bodyweightKg)) return { value: '—', note: '' };
  const note = set.bodyweight || set.reps > 15 ? '（参考値）' : '';
  return { value: estimate1RM(loadOf(set), set.reps).toFixed(1), note };
}

// 単位込みの値。表の列に並べる用
export function rmValue(set) {
  const { value, note } = rmParts(set);
  return value === '—' ? '—' : `${value} kg${note}`;
}

export function rmText(set) {
  return `1RM ${rmValue(set)}`;
}

// 日ごとの推定1RMベスト（その日の最大値）を日付の古い順に返す
// 体重が分からない自重セットは1RMを出せないので除く
export function dailyBest1RMs(sets) {
  const best = new Map();
  for (const set of sets) {
    if (set.bodyweight && !Number.isFinite(set.bodyweightKg)) continue;
    const value = estimate1RM(loadOf(set), set.reps);
    if (!best.has(set.date) || value > best.get(set.date)) best.set(set.date, value);
  }
  return [...best.entries()]
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    .map(([date, value]) => ({ date, value }));
}

// 日ごとの総ボリューム（重量 × 回数の合計）を日付の古い順に返す
// 自重は体重が分かる場合だけ数え、不明なら 0 として日付は残す（グラフ画面と同じ扱い）
export function dailyVolumes(sets) {
  const totals = new Map();
  for (const set of sets) {
    const value = loadOf(set) * set.reps;
    totals.set(set.date, (totals.get(set.date) ?? 0) + value);
  }
  return [...totals.entries()]
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    .map(([date, value]) => ({ date, value: Math.round(value) }));
}

// 1セットの表示。自重は数値の代わりに「自重」
export function setSummary(set) {
  return set.bodyweight
    ? `自重 × ${set.reps} 回`
    : `${formatWeight(set.weight)} kg × ${set.reps} 回`;
}

// 総ボリューム（重量 × 回数の合計）。自重は体重が分かる場合だけ数える
export function volumeOf(sets) {
  return Math.round(sets.reduce((sum, set) => sum + loadOf(set) * set.reps, 0));
}

const pad2 = (value) => String(value).padStart(2, '0');

// 日付文字列の days 日前。UTC で計算し、時刻やタイムゾーンに依存させない
function dateBefore(dateKey, days) {
  const [year, month, day] = dateKey.split('-').map(Number);
  const date = new Date(Date.UTC(year, month - 1, day));
  date.setUTCDate(date.getUTCDate() - days);
  return `${date.getUTCFullYear()}-${pad2(date.getUTCMonth() + 1)}-${pad2(date.getUTCDate())}`;
}

// 記録日までの直近 days 日（記録日を含む）で一番新しい体重。無ければ undefined
// 未来の記録は使わない。同じ日付が複数あれば後から読んだ行を採る
export function latestBodyweight(logs, weightDefIds, date, days = 30) {
  const ids = new Set(weightDefIds);
  const cutoff = dateBefore(date, days);
  let latest;
  for (const log of logs) {
    if (!ids.has(log.metricDefId) || log.date > date || log.date < cutoff) continue;
    if (!latest || log.date >= latest.date) latest = log;
  }
  return latest?.value;
}

// メモに自動で入れる体重の注記。編集で読み込むときに取り除き、保存時に付け直す
const BODYWEIGHT_NOTE = /体重\s*[\d.]+kg/g;

export function stripBodyweightNote(memo) {
  return (memo ?? '').replace(BODYWEIGHT_NOTE, '').trim();
}

// 体重の注記を先頭に置き、ユーザーのメモを続ける。長さで切るときも注記は残す
export function memoWithBodyweight(memo, bodyweightKg, maxLength) {
  const text = stripBodyweightNote(memo);
  if (!Number.isFinite(bodyweightKg)) return text.slice(0, maxLength);
  const note = `体重 ${formatWeight(bodyweightKg)}kg`;
  return (text ? `${note} ${text}` : note).slice(0, maxLength);
}

// 手動の並び（order）を優先し、無ければ保存時刻。古い行は 0 として元の配列順を安定ソートで保つ
export function orderKey(set) {
  return set.order ?? set.createdAt ?? 0;
}

export function sortSets(sets) {
  return [...sets].sort((a, b) => orderKey(a) - orderKey(b));
}

// 部位はこの順で並べる。自由入力の部位は後ろ
const PART_ORDER = ['腕', '肩', '背中', '胸', '脚'];

// 種目ごと履歴の種目セレクトの選択肢。部位が絞られていれば、その部位の未アーカイブ種目だけ
export function exercisesForPart(exercises, part) {
  return exercises.filter((exercise) => !exercise.archived && (!part || exercise.bodyPart === part));
}

// グラフの種目セレクトの既定。記録した日がもっとも多い種目を選ぶ（同じ日に複数セットあっても1日）
// 同じ日数なら並び順の先頭。アーカイブ済みは、ほかに記録のある種目が無いときだけ選ぶ
export function mostTrainedExercise(exercises, sets) {
  const days = trainedDays(sets);
  let best = '';
  let bestKey;
  for (const exercise of exercises) {
    const key = [exercise.archived ? 0 : 1, days.get(exercise.id)?.size ?? 0];
    if (!bestKey || key[0] > bestKey[0] || (key[0] === bestKey[0] && key[1] > bestKey[1])) {
      best = exercise.id;
      bestKey = key;
    }
  }
  return best;
}

// 種目ごとにトレーニングした日。同じ日に何セットやっても1日と数える
// まだ記録が無い種目は Map に無い
export function trainedDays(sets) {
  const days = new Map();
  for (const set of sets) {
    const dates = days.get(set.exerciseId) ?? new Set();
    dates.add(set.date);
    days.set(set.exerciseId, dates);
  }
  return days;
}

// 種目ごとの最終実施日。まだ記録が無い種目は Map に無い
// 日付は 'YYYY-MM-DD' なので、文字列の比較がそのまま日付の比較になる
export function lastTrainedDates(sets) {
  const last = new Map();
  for (const set of sets) {
    const current = last.get(set.exerciseId);
    if (!current || set.date > current) last.set(set.exerciseId, set.date);
  }
  return last;
}

// 種目セレクトの並び。トレーニングした日数が多い順（習慣で回している種目を上に置く）
// 同じ日数なら最終実施日が新しい順、それも同じなら名前順（並びが記録のたびに揺れないように）
// まだ記録の無い種目は名前順で後ろ
export function sortByTrainingDays(exercises, sets) {
  const days = trainedDays(sets);
  const last = lastTrainedDates(sets);
  return [...exercises].sort((a, b) => {
    const daysLeft = days.get(a.id)?.size ?? 0;
    const daysRight = days.get(b.id)?.size ?? 0;
    if (daysLeft !== daysRight) return daysRight - daysLeft;
    const lastLeft = last.get(a.id) ?? '';
    const lastRight = last.get(b.id) ?? '';
    if (lastLeft !== lastRight) return lastLeft > lastRight ? -1 : 1;
    return a.name.localeCompare(b.name, 'ja');
  });
}

// 部位セレクトの並び。決まった順（未知の部位は末尾、同じ位置なら名前順）
// 種目をトレーニングした日数で並べ替えても、部位の並びがそれに引きずられないよう独立させる
export function sortParts(parts) {
  return [...parts].sort((a, b) => partRank(a) - partRank(b) || a.localeCompare(b, 'ja'));
}

// 部位を変えたとき、選択中の種目がその部位に無ければ「すべての種目」（''）に戻す
export function exerciseKeptInPart(exerciseId, exercises, part) {
  if (!exerciseId) return '';
  const found = exercises.find((exercise) => exercise.id === exerciseId);
  return found && (!part || found.bodyPart === part) ? exerciseId : '';
}

// 部位の並び順。一覧のソートと partSummary の順序を同じに保つ（未知の部位は最後）
export function partRank(part) {
  const index = PART_ORDER.indexOf(part);
  return index === -1 ? PART_ORDER.length : index;
}

// 入力した順に積み上げる。手動の並び（order）、無ければ作成時刻（createdAt）の昇順
// 同じ種目でも連続していなければ別グループにする（ベンチ→スクワット→ベンチ は3グループ）
export function groupSets(sets, exercises) {
  const found = new Map(exercises.map((exercise) => [exercise.id, exercise]));
  const ordered = sortSets(sets);
  const groups = [];
  for (const set of ordered) {
    const last = groups[groups.length - 1];
    if (last && last.sets[0].exerciseId === set.exerciseId) {
      last.sets.push(set);
      continue;
    }
    groups.push({
      name: found.get(set.exerciseId)?.name ?? '不明な種目',
      bodyPart: found.get(set.exerciseId)?.bodyPart ?? '',
      sets: [set],
    });
  }
  return groups;
}

// 見出しの数値の部分。種目名をセレクトに任せる記録画面でも同じ部品を使う
export function groupStats(group) {
  return [
    el('strong', { text: rmText(bestSet(group.sets)) }),
    el('span', { text: `・ボリューム ${volumeOf(group.sets)} kg` }),
  ];
}

// ベストかどうかは言葉ではなく強調（strong）で示す
export function groupTitle(group) {
  const part = group.bodyPart ? `（${group.bodyPart}）` : '';
  return [el('span', { text: `${group.name}${part} ` }), ...groupStats(group)];
}

export function partSummary(groups) {
  const parts = [...new Set(groups.map((group) => group.bodyPart).filter(Boolean))];
  return parts.sort((a, b) => partRank(a) - partRank(b)).join('・');
}

export function bestSet(sets) {
  return sets.reduce((best, set) =>
    estimate1RM(loadOf(set), set.reps) > estimate1RM(loadOf(best), best.reps) ? set : best,
  );
}
