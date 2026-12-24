import { Transcript } from '/segments.js';
import { Vad, toWav } from '/vad.js';
import * as OpenCC from '/opencc.js';

const $ = (id) => document.getElementById(id);
const toTaiwan = OpenCC.Converter({ from: 'cn', to: 'twp' });
const NAMES = { zh: '中文', pl: 'Polski' };
const TAG = { zh: 'zh-TW', pl: 'pl-PL' };
const other = (lang) => (lang === 'zh' ? 'pl' : 'zh');
const show = (text, lang) => (lang === 'zh' ? toTaiwan(text) : text).trim();

const IDLE_LIMIT = 10 * 60_000;
const MAX_RETRIES = 5;

let transcript = new Transcript();
let segments = [];
let mode = 'translate';
let turns = []; // 聊天紀錄：{lang, user, pl, zh, tip}
let session = null; // 目前這次通話；換掉它，舊的非同步工作就會自行失效

// ---------- 畫面 ----------
function status(text, isError = false) {
  if ($('status').textContent !== text) $('status').textContent = text;
  $('status').classList.toggle('error', isError);
}

const TEXT = {
  translate: {
    speak: '朗讀譯文', intro: '按下開始，兩個人直接輪流說話。', introPl: 'Proszę mówić po polsku.',
    ready: '聆聽中，請說中文或波蘭文', hearing: '聽你說…停頓一下就會翻譯', busy: '翻譯中…', last: '正在翻譯最後一句…',
  },
  chat: {
    speak: '朗讀回答', intro: '按下開始，跟助手聊天。說中文或波蘭文都可以。', introPl: 'Cześć! O czym porozmawiamy?',
    ready: '輪到你說，中文或波蘭文都可以', hearing: '聽你說…停頓一下就會回答', busy: '助手正在想…', last: '正在回答最後一句…',
  },
};

function setMode(next) {
  if (next === mode) return;
  if (session) stop();
  else stopSpeaking();
  mode = next;
  for (const b of $('mode').children) b.setAttribute('aria-pressed', String(b.dataset.mode === mode));
  $('speak-label').textContent = TEXT[mode].speak;
  $('intro').textContent = TEXT[mode].intro;
  $('intro-pl').textContent = TEXT[mode].introPl;
  $('log').replaceChildren();
  draw();
  $('scroll').scrollTop = $('scroll').scrollHeight;
}

/** 重畫目前模式的內容。 */
function draw() {
  if (mode === 'chat') renderChat();
  else render(transcript.apply([]).view);
}

function chatRow(className, name, parts, onReplay) {
  const li = document.createElement('li');
  li.className = `seg ${className}`;
  const who = document.createElement('div');
  who.className = 'who';
  who.append(name);
  if (onReplay) {
    const b = Object.assign(document.createElement('button'), { className: 'replay', type: 'button', textContent: '重播', onclick: onReplay });
    who.append(b);
  }
  li.append(who);
  for (const [cls, lang, text] of parts) {
    if (text) li.append(Object.assign(document.createElement('p'), { className: cls, lang: TAG[lang], textContent: text }));
  }
  return li;
}

function renderChat() {
  $('empty').hidden = turns.length > 0;
  const box = $('scroll');
  const pinned = box.scrollHeight - box.scrollTop - box.clientHeight < 120;
  $('log').replaceChildren(...turns.flatMap((t) => [
    chatRow('me', '你', [['original', t.lang, show(t.user, t.lang)]]),
    ...(t.pl ? [chatRow('bot', '助手', [
      ['translation', 'pl', t.pl], ['meaning', 'zh', show(t.zh, 'zh')], ['tip', 'zh', t.tip && `小提醒：${show(t.tip, 'zh')}`],
    ], () => say(t.pl, 'pl'))] : []),
  ]));
  if (pinned) box.scrollTop = box.scrollHeight;
}

function render(view) {
  segments = view;
  $('empty').hidden = view.length > 0;
  const log = $('log');
  const box = $('scroll');
  const pinned = box.scrollHeight - box.scrollTop - box.clientHeight < 120;

  while (log.children.length > view.length) log.lastChild.remove();
  view.forEach((s, i) => {
    const li = log.children[i] ?? log.appendChild(createRow());
    const known = s.lang in NAMES;
    const target = other(s.lang);
    li.className = `seg ${s.lang}`;
    li.querySelector('.name').textContent = NAMES[s.lang] ?? `其他語言（${s.lang}）`;
    const o = li.querySelector('.original');
    o.lang = TAG[s.lang] ?? s.lang;
    o.textContent = show(s.original, s.lang);
    const t = li.querySelector('.translation');
    t.lang = TAG[target];
    t.textContent = known ? show(s.translation, target) || (s.done ? '（沒有譯文）' : '…') : '';
    const replay = li.querySelector('.replay');
    replay.hidden = !s.done || !s.translation;
    replay.onclick = () => speak(s);
  });
  if (pinned) box.scrollTop = box.scrollHeight;
}

function createRow() {
  const li = document.createElement('li');
  li.innerHTML = '<div class="who"><span class="name"></span><button class="replay" type="button" hidden>重播</button></div><p class="original"></p><p class="translation"></p>';
  return li;
}

// ---------- 朗讀 ----------
// Chrome 有時不會送出「唸完了」的事件，所以每句都設期限，避免一直不收音。
const speaking = new Map(); // utterance → 期限；同時保留參照，避免被瀏覽器回收
let quietUntil = 0;
function isSpeaking() {
  const now = performance.now();
  for (const [u, deadline] of speaking) {
    if (now > deadline) speaking.delete(u);
  }
  return speaking.size > 0 || now < quietUntil;
}

function pickVoice(lang) {
  const voices = speechSynthesis.getVoices().filter((v) => v.lang.replace('_', '-') === TAG[lang]);
  return voices.find((v) => /Zosia|Meijia|美佳/.test(v.name)) ?? voices.find((v) => v.localService) ?? voices[0];
}

function speak(seg) {
  const lang = other(seg.lang);
  if (seg.lang in NAMES) say(show(seg.translation, lang), lang);
}

function say(text, lang) {
  if (!text) return;
  const voice = pickVoice(lang);
  if (!voice) return status(`這台電腦沒有${lang === 'pl' ? '波蘭文' : '台灣中文'}語音，無法朗讀`, true);
  const u = new SpeechSynthesisUtterance(text);
  u.voice = voice;
  u.lang = TAG[lang];
  const seconds = 2 + text.length * (lang === 'zh' ? 0.35 : 0.12);
  const last = Math.max(performance.now(), ...speaking.values());
  speaking.set(u, last + seconds * 1000);
  u.onend = u.onerror = () => {
    if (speaking.delete(u)) quietUntil = performance.now() + 300; // 等喇叭餘音散掉
  };
  speechSynthesis.speak(u);
}

function stopSpeaking() {
  speechSynthesis.cancel();
  speaking.clear();
}

// ---------- 對話 ----------
function onTokens(tokens) {
  const { view, finished } = transcript.apply(tokens);
  render(view);
  if ($('speak').checked) finished.forEach(speak);
}

function setRunning(on) {
  $('toggle').classList.toggle('on', on);
  $('toggle-label').textContent = on ? '停止' : '開始';
  $('level').style.transform = 'scaleX(0)';
}

function stop(message = '已停止', isError = false, keepSpeaking = false) {
  const s = session;
  session = null;
  if (s) {
    clearInterval(s.timer);
    clearTimeout(s.retryTimer);
    s.stream?.getTracks().forEach((t) => t.stop());
    s.audio?.close();
    s.ws?.close();
    s.abort?.abort();
  }
  if (!keepSpeaking) stopSpeaking();
  transcript.close();
  draw();
  setRunning(false);
  status(message, isError);
}

async function start() {
  const s = { retries: 0, lastSpeech: Date.now(), pong: 0, abort: new AbortController() };
  session = s;
  stopSpeaking();
  setRunning(true);
  status('正在開啟麥克風…');
  try {
    const stream = await navigator.mediaDevices.getUserMedia({
      audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true, autoGainControl: true },
    });
    if (session !== s) return stream.getTracks().forEach((t) => t.stop());
    s.stream = stream;
    stream.getAudioTracks()[0].onended = () => session === s && stop('麥克風已中斷', true);
    s.audio = new AudioContext({ sampleRate: 16000 });
    await s.audio.audioWorklet.addModule('/mic-worklet.js');
    if (session !== s) return;
    const mic = new AudioWorkletNode(s.audio, 'mic', { numberOfOutputs: 0, channelCount: 1, channelCountMode: 'explicit' });
    s.audio.createMediaStreamSource(stream).connect(mic);
    mic.port.onmessage = (e) => session === s && sendAudio(s, e.data);
    await s.audio.resume();
  } catch (e) {
    if (session !== s) return;
    const text = { NotAllowedError: '沒有麥克風權限，請在瀏覽器與「系統設定 › 隱私權與安全性 › 麥克風」允許', NotFoundError: '找不到麥克風' }[e.name];
    return stop(text ?? `無法開啟麥克風：${e.message}`, true);
  }
  s.timer = setInterval(() => heartbeat(s), 5000);
  if (provider === 'soniox') return connect(s);
  s.vad = new Vad();
  s.queue = Promise.resolve();
  s.jobs = 0;
}

function sendAudio(s, buffer) {
  const pcm = new Int16Array(buffer);
  // 用喇叭朗讀時改送靜音，避免把自己的聲音又翻譯一次。
  const muted = isSpeaking() && !$('headphones').checked;
  if (muted) pcm.fill(0);
  let peak = 0;
  for (const x of pcm) peak = Math.max(peak, Math.abs(x));
  $('level').style.transform = `scaleX(${Math.min(1, peak / 16000)})`;
  if (s.vad) return listen(s, pcm, muted);
  if (s.ready && s.ws.readyState === WebSocket.OPEN) {
    s.ws.send(buffer);
    status(muted ? '朗讀中，請稍候再說' : '聆聽中，請說中文或波蘭文');
  }
}

// ---------- 高科 iAI：說完一句，送出一句 ----------
function listen(s, pcm, muted) {
  if (s.finishing) return;
  if (muted) s.vad.reset();
  else {
    const speech = s.vad.push(pcm);
    if (s.vad.active || speech) { s.lastSpeech = Date.now(); s.notice = ''; }
    if (speech) enqueue(s, speech);
  }
  if (s.notice) status(s.notice, s.noticeIsError);
  else if (muted) status('朗讀中，請稍候再說');
  else if (s.vad.active) status(TEXT[mode].hearing);
  else status(s.jobs ? TEXT[mode].busy : TEXT[mode].ready);
}

function enqueue(s, pcm) {
  const language = $('language').value;
  s.jobs++;
  s.queue = s.queue.then(async () => {
    if (session === s) await (mode === 'chat' ? chatOne : translateOne)(s, toWav(pcm), language);
    s.jobs--;
  });
}

async function translateOne(s, wav, language) {
  let source = '';
  await request(s, `/api/translate?language=${language}`, wav, (m) => {
    if (m.original) {
      source = m.lang;
      onTokens([{ text: m.original, language: source, translation_status: 'original', is_final: true }]);
    }
    if (m.delta) onTokens([{ text: m.delta, source_language: source, translation_status: 'translation', is_final: true }]);
    if (m.done) onTokens([{ text: '<end>', is_final: true }]);
  });
}

async function chatOne(s, wav, language) {
  const history = turns.filter((t) => t.pl).slice(-12).map(({ user, pl, zh }) => ({ user, pl, zh }));
  const body = new FormData();
  body.set('audio', new Blob([wav], { type: 'audio/wav' }), 'speech.wav');
  body.set('history', JSON.stringify(history));
  let turn = null;
  await request(s, `/api/chat?language=${language}`, body, (m) => {
    if (m.original) turns.push(turn = { lang: m.lang, user: m.original });
    if (m.reply) {
      if (!turns.includes(turn)) return; // 等回答時按了清除
      Object.assign(turn, m.reply);
      if ($('speak').checked) say(turn.pl, 'pl');
    }
    if (m.tip && turn) turn.tip = m.tip;
    renderChat();
  });
}

/** 送出一句話，逐行處理伺服器回傳的事件。 */
async function request(s, url, body, onEvent) {
  const handle = (m) => {
    if (m.error) throw Object.assign(new Error(m.error), { code: m.code, known: true });
    if (m.empty) { s.notice = '剛才沒聽清楚，請再說一次'; s.noticeIsError = false; }
    else onEvent(m);
  };
  try {
    const r = await fetch(url, { method: 'POST', body, signal: s.abort.signal });
    if (!r.ok) {
      const { message, code } = await r.json();
      handle({ error: message, code });
    }
    const reader = r.body.pipeThrough(new TextDecoderStream()).getReader();
    let buffer = '';
    for (;;) {
      const { value, done } = await reader.read();
      if (session !== s) return;
      if (done) break;
      const lines = (buffer + value).split('\n');
      buffer = lines.pop();
      lines.filter(Boolean).forEach((l) => handle(JSON.parse(l)));
    }
  } catch (e) {
    if (session !== s) return;
    transcript.close();
    draw();
    if (['no_key', 'bad_key', 'no_model'].includes(e.code)) return stop(e.message, true);
    s.notice = e.known ? e.message : '連線中斷，請再說一次';
    s.noticeIsError = true;
  }
}

/** 按停止時，先把最後一句翻完。 */
async function finish(s) {
  s.finishing = true;
  s.stream.getTracks().forEach((t) => t.stop());
  const last = s.vad.flush();
  if (last) enqueue(s, last);
  if (s.jobs) status(TEXT[mode].last);
  await s.queue;
  if (session === s) stop(s.notice || '已停止', Boolean(s.notice && s.noticeIsError), true);
}

function heartbeat(s) {
  if (Date.now() - s.lastSpeech > IDLE_LIMIT) return stop('10 分鐘沒有人說話，已自動停止');
  if (!s.ready) return;
  if (Date.now() - s.pong > 12_000) return s.drop();
  s.ws.send(JSON.stringify({ type: 'ping' }));
}

async function connect(s) {
  status(s.retries ? '連線中斷，正在重新連線…' : '正在連線…');
  s.ready = false;
  let ws = null;
  let dropped = false;
  const drop = () => {
    if (dropped || session !== s) return;
    dropped = true;
    s.ready = false;
    if (ws) { ws.onmessage = null; ws.close(); }
    const { view, finished } = transcript.close();
    render(view);
    if ($('speak').checked) finished.forEach(speak);
    if (++s.retries > MAX_RETRIES) return stop('無法連上翻譯服務，請檢查網路後再試', true);
    status('連線中斷，正在重新連線…');
    s.retryTimer = setTimeout(() => connect(s), 500 * 2 ** (s.retries - 1));
  };
  s.drop = drop;

  let data;
  try {
    const r = await fetch('/api/token', { method: 'POST' });
    data = await r.json();
    if (session !== s) return;
    if (!r.ok) {
      if (data.code === 'no_key' || data.code === 'bad_key') return stop(data.message, true);
      return drop();
    }
  } catch {
    return drop();
  }

  ws = new WebSocket('wss://stt-rt.soniox.com/transcribe-websocket', ['soniox-api-key', data.token]);
  s.ws = ws;
  ws.onopen = () => {
    if (session !== s) return ws.close();
    ws.send(JSON.stringify({
      model: 'stt-rt-v6',
      audio_format: 'pcm_s16le',
      sample_rate: 16000,
      num_channels: 1,
      language_hints: ['zh', 'pl'],
      enable_language_identification: true,
      enable_endpoint_detection: true,
      max_endpoint_delay_ms: 1200,
      translation: { type: 'two_way', language_a: 'zh', language_b: 'pl' },
      context: { general: [{ key: 'setting', value: 'Face-to-face conversation between a Taiwanese Mandarin speaker and a Polish speaker' }] },
    }));
    s.pong = Date.now();
    s.ready = true;
  };
  ws.onmessage = (e) => {
    if (session !== s) return;
    const m = JSON.parse(e.data);
    if (m.error_code) {
      console.error('Soniox', m.error_code, m.error_type, m.error_message);
      const retryable = m.error_code === 408 || m.error_code === 413 || m.error_code >= 500 || m.error_type === 'temp_api_key_session_expired';
      if (retryable) return drop();
      return stop(m.error_code === 402 ? 'Soniox 餘額不足，請到主控台儲值' : `翻譯服務錯誤：${m.error_message}`, true);
    }
    if (m.type === 'pong') { s.pong = Date.now(); return; }
    if (!m.tokens) return;
    s.retries = 0;
    if (m.tokens.some((t) => t.text.trim() && !t.text.startsWith('<'))) s.lastSpeech = Date.now();
    onTokens(m.tokens);
  };
  ws.onclose = drop;
}

function chatText() {
  return turns.map((t) => [
    `你：${show(t.user, t.lang)}`,
    t.pl && `助手：${t.pl}\n→ ${show(t.zh, 'zh')}`,
    t.tip && `小提醒：${show(t.tip, 'zh')}`,
  ].filter(Boolean).join('\n')).join('\n\n');
}

async function demo() {
  setMode('translate');
  const s = {};
  session = s;
  transcript = new Transcript();
  setRunning(true);
  status('示範播放中（不會使用麥克風）');
  const { playDemo } = await import('/demo.js');
  await playDemo(onTokens, () => session === s, isSpeaking);
  if (session === s) stop('示範結束');
}

$('toggle').onclick = () => {
  if (!session) return start();
  if (session.vad && !session.finishing) return finish(session);
  stop();
};
$('demo').onclick = demo;
$('speak').onchange = () => $('speak').checked || stopSpeaking();
$('clear').onclick = () => {
  stopSpeaking();
  if (mode === 'chat') turns = [];
  else transcript = new Transcript();
  draw();
};
for (const b of $('mode').children) b.onclick = () => setMode(b.dataset.mode);
$('copy').onclick = async () => {
  const text = mode === 'chat' ? chatText() : segments
    .map((x) => `${NAMES[x.lang] ?? x.lang}：${show(x.original, x.lang)}\n→ ${show(x.translation, other(x.lang))}`)
    .join('\n\n');
  if (!text) return status('還沒有對話可以複製');
  try {
    await navigator.clipboard.writeText(text);
    $('copy').textContent = '已複製';
    setTimeout(() => ($('copy').textContent = '複製對話'), 1500);
  } catch { status('無法複製，請確認瀏覽器權限', true); }
};

speechSynthesis.getVoices(); // 提早載入語音清單
const { hasKey, provider } = await fetch('/api/status').then((r) => r.json());
$('setup').hidden = hasKey;
$('language-box').hidden = $('mode').hidden = provider !== 'iai';
if (provider === 'soniox') {
  $('key-link').href = 'https://console.soniox.com';
  $('key-link').textContent = 'Soniox 主控台';
  $('key-name').textContent = 'SONIOX_API_KEY=';
}
if (!hasKey) status('尚未設定金鑰');
