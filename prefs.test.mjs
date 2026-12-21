import assert from 'node:assert/strict';
import test from 'node:test';
import {
  clearRecordDraft,
  loadRecordDraft,
  normalizeRecordDraft,
  recordDraftHasInput,
  saveRecordDraft,
} from './prefs.js';

test('normalizeRecordDraft は下書きの形を整え、日付が壊れていれば null にする', () => {
  assert.equal(normalizeRecordDraft(null), null);
  assert.equal(normalizeRecordDraft({ date: '2026-12' }), null);
  assert.deepEqual(normalizeRecordDraft({
    date: '2026-12-21',
    weight: '80',
    reps: 5,
    bodyweight: 'yes',
    memo: 'memo',
    editingId: 12,
  }), {
    date: '2026-12-21',
    part: '',
    exerciseId: '',
    bodyweight: false,
    weight: '80',
    reps: '',
    memo: 'memo',
    editingId: null,
  });
});

test('recordDraftHasInput は入力中だけを下書きとみなす', () => {
  const base = { date: '2026-12-21', part: '', exerciseId: '', bodyweight: false, weight: '', reps: '', memo: '', editingId: null };
  assert.equal(recordDraftHasInput(base), false);
  assert.equal(recordDraftHasInput({ ...base, memo: '   ' }), false);
  assert.equal(recordDraftHasInput({ ...base, weight: '80' }), true);
  assert.equal(recordDraftHasInput({ ...base, bodyweight: true }), true);
});

test('下書きは1件だけ保存され、壊れた値は無いものとして読み込み、消せる', () => {
  const store = new Map();
  globalThis.localStorage = {
    getItem: (key) => store.get(key) ?? null,
    setItem: (key, value) => store.set(key, String(value)),
    removeItem: (key) => store.delete(key),
  };
  try {
    const draft = { date: '2026-12-21', part: '胸', exerciseId: 'bench', bodyweight: false, weight: '80', reps: '5', memo: 'memo', editingId: 'set-1' };
    saveRecordDraft(draft);
    assert.deepEqual(loadRecordDraft(), draft);
    clearRecordDraft();
    assert.equal(loadRecordDraft(), null);
    store.set('owa-record-draft', '{broken');
    assert.equal(loadRecordDraft(), null);
  } finally {
    delete globalThis.localStorage;
  }
});
