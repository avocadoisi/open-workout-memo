// 端末に保存する設定（配色・ヘッダーのタイトル）。実色は styles.css のパレット定義にある
export const THEMES = [
  { id: 'gruvbox', label: 'gruvbox light', swatch: '#af3a03' },
  { id: 'catppuccin', label: 'catppuccin latte', swatch: '#1e66f5' },
  { id: 'tokyonight', label: 'tokyonight night', swatch: '#bb9af7' },
];

const THEME_KEY = 'owa-theme';
const TITLE_KEY = 'owa-title';
export const DEFAULT_TITLE = '挙上log';
export const TITLE_MAX = 12;

export function currentTheme() {
  const id = document.documentElement.dataset.theme;
  return THEMES.some((theme) => theme.id === id) ? id : THEMES[0].id;
}

export function applyTheme(id) {
  document.documentElement.dataset.theme = id;
  localStorage.setItem(THEME_KEY, id);
  const bg = getComputedStyle(document.documentElement).getPropertyValue('--bg').trim();
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', bg);
}

export function currentTitle() {
  return localStorage.getItem(TITLE_KEY) || DEFAULT_TITLE;
}

// 「挙上log」の文字はヘッダーとタブに出る
export function applyTitle(value) {
  const title = String(value).trim().slice(0, TITLE_MAX) || DEFAULT_TITLE;
  localStorage.setItem(TITLE_KEY, title);
  document.title = title;
  const brand = document.getElementById('brand-title');
  if (brand) brand.textContent = title;
  return title;
}

// 画面ごとに最後に選んだ部位と種目。開き直したときに既定へ戻さない
// 種目を選んで過去を見てから戻る行き来で、選択が毎回デフォルトに戻るのを防ぐ
const SELECTED_PREFIX = 'owa-selected-';

export function lastSelection(view) {
  try {
    const value = JSON.parse(localStorage.getItem(SELECTED_PREFIX + view) ?? '{}');
    return value && typeof value === 'object' ? value : {};
  } catch {
    // 壊れた値は無いものとして扱う（既定の選び方に戻すだけ）
    return {};
  }
}

export function rememberSelection(view, selection) {
  try {
    localStorage.setItem(SELECTED_PREFIX + view, JSON.stringify(selection));
  } catch {
    // 保存できなくても画面は使えるので、選択の記憶だけあきらめる
  }
}

// 記録フォームの入力途中を残す下書き。1件だけ持ち、保存・キャンセルで消す
const RECORD_DRAFT_KEY = 'owa-record-draft';

function draftText(value) {
  return typeof value === 'string' ? value : '';
}

export function normalizeRecordDraft(value) {
  if (!value || typeof value !== 'object') return null;
  if (typeof value.date !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value.date)) return null;
  return {
    date: value.date,
    part: draftText(value.part),
    exerciseId: draftText(value.exerciseId),
    bodyweight: value.bodyweight === true,
    weight: draftText(value.weight),
    reps: draftText(value.reps),
    memo: draftText(value.memo),
    editingId: typeof value.editingId === 'string' && value.editingId ? value.editingId : null,
  };
}

export function recordDraftHasInput(draft) {
  if (!draft) return false;
  return Boolean(draft.bodyweight || draft.weight.trim() || draft.reps.trim() || draft.memo.trim());
}

export function loadRecordDraft() {
  try {
    return normalizeRecordDraft(JSON.parse(localStorage.getItem(RECORD_DRAFT_KEY) ?? 'null'));
  } catch {
    // 壊れた下書きは無いものとして扱う（通常の記録画面を開くだけ）
    return null;
  }
}

export function saveRecordDraft(draft) {
  const clean = normalizeRecordDraft(draft);
  if (!clean) return;
  try {
    localStorage.setItem(RECORD_DRAFT_KEY, JSON.stringify(clean));
  } catch {
    // 保存できなくても画面は使えるので、下書きだけあきらめる
  }
}

export function clearRecordDraft() {
  try {
    localStorage.removeItem(RECORD_DRAFT_KEY);
  } catch {
    // 下書きが消せなくても記録操作は続けられる
  }
}
