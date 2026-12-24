import test from 'node:test';
import assert from 'node:assert/strict';
import { Transcript } from '../public/segments.js';

const o = (text, language, is_final = true) => ({ text, language, is_final, translation_status: 'original' });
const t = (text, source_language, is_final = true) => ({ text, source_language, is_final, translation_status: 'translation' });
const END = { text: '<end>', is_final: true };

test('未定稿文字會被取代，不會重複累加', () => {
  const tr = new Transcript();
  tr.apply([o('Dzi', 'pl', false)]);
  const { view } = tr.apply([o('Dzień', 'pl'), o(' dobry', 'pl', false), t('你', 'pl', false)]);
  assert.equal(view.length, 1);
  assert.equal(view[0].original, 'Dzień dobry');
  assert.equal(view[0].translation, '你');
  assert.equal(tr.apply([]).view[0].original, 'Dzień');
});

test('句尾只回報一次', () => {
  const tr = new Transcript();
  const { finished } = tr.apply([o('Tak', 'pl'), t('是', 'pl'), END]);
  assert.deepEqual(finished.map((s) => s.translation), ['是']);
  assert.equal(tr.apply([END]).finished.length, 0);
});

test('換語言就換一句，晚到的譯文接回原句並一起朗讀', () => {
  const tr = new Transcript();
  tr.apply([o('Tak', 'pl'), o('你好', 'zh'), t('是', 'pl'), t('Cześć', 'zh')]);
  const { view, finished } = tr.apply([END]);
  assert.deepEqual(view.map((s) => [s.lang, s.translation]), [['pl', '是'], ['zh', 'Cześć']]);
  assert.equal(finished.length, 2);
});

test('中斷時收尾，之後另起新句', () => {
  const tr = new Transcript();
  tr.apply([o('Tak', 'pl'), t('是', 'pl')]);
  assert.equal(tr.close().finished.length, 1);
  assert.equal(tr.apply([o('Nie', 'pl')]).view.length, 2);
});
