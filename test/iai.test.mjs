import test from 'node:test';
import assert from 'node:assert/strict';
import { ask, buildChat, cleanHistory, guessLanguage, isPhantom, parseReply, parseTip, visible } from '../iai.mjs';
import { Vad, toWav } from '../public/vad.js';

const frame = (amp) => Int16Array.from({ length: 1600 }, (_, i) => Math.sin(i / 5) * amp);
const feed = (vad, amp, n) => Array.from({ length: n }, () => vad.push(frame(amp))).filter(Boolean);

test('推理內容不會顯示', () => {
  assert.equal(visible('<thi'), '');
  assert.equal(visible('<think>嗯'), '');
  assert.equal(visible('<think>嗯</think>\n你好'), '你好');
  assert.equal(visible('Dzień'), 'Dzień');
});

test('停頓後切出一句，含開口前的緩衝', () => {
  const vad = new Vad();
  assert.equal(feed(vad, 30, 10).length, 0);
  assert.equal(feed(vad, 8000, 15).length, 0);
  assert.equal(feed(vad, 30, 5).length, 0); // 短暫停頓不切
  feed(vad, 8000, 5);
  const [speech] = feed(vad, 30, 10);
  assert.equal(speech.length, (3 + 15 + 5 + 5 + 8) * 1600);
  assert.equal(vad.active, false);
});

test('單一雜音不算說話，太長的話會強制切句', () => {
  const vad = new Vad();
  feed(vad, 8000, 1);
  assert.equal(feed(vad, 30, 20).length, 0);
  assert.equal(feed(vad, 8000, 260).length, 1);
});

test('WAV 檔頭正確', () => {
  const b = Buffer.from(toWav(frame(100)));
  assert.equal(b.length, 44 + 3200);
  assert.equal(b.toString('ascii', 0, 4) + b.toString('ascii', 8, 16), 'RIFFWAVEfmt ');
  assert.equal(b.readUInt32LE(24), 16000);
});

test('雜音不會被切成一句話', () => {
  const vad = new Vad();
  const noise = () => Int16Array.from({ length: 1600 }, () => (Math.random() * 2 - 1) * 6000);
  for (let i = 0; i < 10; i++) vad.push(noise());
  assert.equal(feed(vad, 30, 10).length, 0);
  assert.equal(vad.active, false);
});

test('擋掉辨識模型編造的套語，保留正常短句', () => {
  const bad = ['Dziękuje za oglądanie!', '字幕志愿者 杨茜茜', '请不吝点赞 订阅', '優優獨播劇場', '感謝觀看', '.'];
  for (const text of bad) assert.equal(isPhantom({ text, confidence: -0.3 }), true, text);
  for (const text of ['Dziękuję.', '谢谢', '好', 'Tak.']) assert.equal(isPhantom({ text, confidence: -0.87 }), false, text);
  assert.equal(isPhantom({ text: '好', confidence: -1.5 }), true);
});

test('語言判斷：相近語言重聽，其他視為雜音', () => {
  assert.deepEqual(guessLanguage({ text: 'Tak', language: 'pl' }), { lang: 'pl' });
  assert.deepEqual(guessLanguage({ text: 'Так', language: 'ru' }), { lang: 'pl', retry: true });
  assert.deepEqual(guessLanguage({ text: '你好', language: 'zh' }), { lang: 'zh' });
  assert.equal(guessLanguage({ text: 'you', language: 'en', confidence: -1.2 }), null);
  assert.deepEqual(guessLanguage({ text: 'Hey', language: 'en', confidence: -0.3 }), { lang: 'pl', retry: true });
});

test('背景聲被麥克風放大時，仍會在說完後一秒內斷句', () => {
  const make = (tone, noise) => Int16Array.from({ length: 1600 }, (_, i) =>
    (Math.sin(i / 12) * tone + (Math.random() * 2 - 1) * noise) * 32767);
  const vad = new Vad();
  for (let i = 0; i < 20; i++) vad.push(make(0, 0.003));
  for (let i = 0; i < 15; i++) vad.push(make(0.3, 0.003));
  const ended = Array.from({ length: 10 }, () => vad.push(make(0, 0.05))).some(Boolean);
  assert.equal(ended, true);
});

test('聊天：解析回答與文法提醒', () => {
  const raw = '<think>x</think>\n**PL:** Cześć! Jak się masz?\nZH：嗨！你好嗎？';
  assert.deepEqual(parseReply(raw), { pl: 'Cześć! Jak się masz?', zh: '嗨！你好嗎？' });
  assert.equal(parseReply('亂寫一通').pl, '');
  assert.equal(parseTip('Lubię kawę.｜kawa 要用 kawę。', 'Ja lubić kawa.'), 'Lubię kawę.（kawa 要用 kawę）');
  assert.equal(parseTip('OK', 'Lubię kawę.'), '');
  assert.equal(parseTip('Lubię kawę!｜很好', 'lubię kawę'), '');
});

test('聊天：帶入前文，忽略格式不對的紀錄', () => {
  const turn = { user: '你好', pl: 'Cześć!', zh: '嗨！' };
  assert.deepEqual(cleanHistory([turn, null, { user: 1 }, { role: 'system' }]), [turn]);
  assert.equal(cleanHistory(Array(30).fill(turn)).length, 12);
  assert.deepEqual(cleanHistory('x'), []);
  assert.deepEqual(buildChat([turn], '再見').map((m) => m.role), ['system', 'user', 'assistant', 'user']);
});

test('主要模型塞住或失敗時改用備用模型，之後先問備用', async (t) => {
  const asked = [];
  const fail = new Set();
  t.mock.method(console, 'error', () => {});
  t.mock.method(globalThis, 'fetch', (_url, { body, signal }) => {
    const { model } = JSON.parse(body);
    asked.push(model);
    if (fail.has(model)) return Promise.resolve(new Response('', { status: 500 }));
    if (model !== 'stuck') return Promise.resolve(new Response(model));
    return new Promise((_, reject) => signal.addEventListener('abort', () => reject(signal.reason)));
  });
  const run = async (m) => (await ask({}, m, {}, '測試', 20)).text();
  assert.equal(await run('fast'), 'fast');
  assert.deepEqual(asked.splice(0), ['fast']);
  assert.equal(await run('stuck'), 'Furen-large');
  assert.deepEqual(asked.splice(0), ['stuck', 'Furen-large']);
  assert.equal(await run('stuck'), 'Furen-large');
  assert.deepEqual(asked.splice(0), ['Furen-large']);
  fail.add('broken');
  assert.equal(await run('broken'), 'Furen-large');
  fail.add('Furen-large').add('broken2');
  await assert.rejects(run('broken2'), { code: 'upstream' });
});
