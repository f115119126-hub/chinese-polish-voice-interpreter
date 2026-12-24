import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { parseEnv } from 'node:util';
import { IaiError, chat, cleanHistory, translate } from './iai.mjs';

const PORT = Number(process.env.PORT) || 5178;
const at = (p) => fileURLToPath(new URL(p, import.meta.url));

// 只提供白名單內的檔案，.env 永遠不會被送出去。
const FILES = {
  '/': ['public/index.html', 'text/html'],
  '/style.css': ['public/style.css', 'text/css'],
  '/app.js': ['public/app.js', 'text/javascript'],
  '/segments.js': ['public/segments.js', 'text/javascript'],
  '/vad.js': ['public/vad.js', 'text/javascript'],
  '/demo.js': ['public/demo.js', 'text/javascript'],
  '/mic-worklet.js': ['public/mic-worklet.js', 'text/javascript'],
  '/opencc.js': ['node_modules/opencc-js/dist/esm/cn2t.js', 'text/javascript'],
};

// 每次重新讀 .env，貼上金鑰後不必重開伺服器。
async function config() {
  let file = {};
  try {
    file = parseEnv(await readFile(at('.env'), 'utf8'));
  } catch (e) {
    if (e.code !== 'ENOENT') throw e;
  }
  const get = (k) => file[k]?.trim() || process.env[k]?.trim() || '';
  const cfg = Object.fromEntries(
    ['PROVIDER', 'IAI_API_KEY', 'IAI_MODEL', 'IAI_CHAT_MODEL', 'IAI_TIP_MODEL', 'IAI_ASR_MODEL', 'IAI_BASE_URL', 'SONIOX_API_KEY'].map((k) => [k, get(k)]),
  );
  cfg.PROVIDER = cfg.PROVIDER === 'soniox' ? 'soniox' : 'iai';
  return cfg;
}

const MAX_AUDIO = 2 * 1024 * 1024;

async function handleSpeech(req, res, language, chatting) {
  const cfg = await config();
  if (!cfg.IAI_API_KEY) return json(res, 503, { code: 'no_key', message: '尚未設定高科 iAI 金鑰' });
  const chunks = [];
  let size = 0;
  for await (const c of req) {
    if ((size += c.length) > MAX_AUDIO) return json(res, 413, { code: 'too_long', message: '這段話太長了' });
    chunks.push(c);
  }
  let audio = Buffer.concat(chunks);
  let history = [];
  if (chatting) {
    // 聊天時同時送來錄音與前幾輪對話；伺服器本身不保存內容。
    try {
      const form = await new Response(audio, { headers: { 'content-type': req.headers['content-type'] ?? '' } }).formData();
      audio = Buffer.from(await form.get('audio').arrayBuffer());
      history = cleanHistory(JSON.parse(form.get('history')));
    } catch {
      return json(res, 400, { code: 'bad_request', message: '聊天內容格式錯誤，請重新整理頁面' });
    }
  }
  res.writeHead(200, { 'content-type': 'application/x-ndjson; charset=utf-8', 'cache-control': 'no-store' });
  const seconds = ((audio.length - 44) / 32000).toFixed(1);
  try {
    for await (const event of chatting ? chat(cfg, audio, language, history) : translate(cfg, audio, language)) {
      if (res.destroyed) return;
      if (event.empty) console.log(`${seconds} 秒語音：判斷為雜音，已忽略`);
      if (event.done) console.log(`${seconds} 秒語音：${chatting ? '已回答' : '已翻譯'}`);
      res.write(JSON.stringify(event) + '\n');
    }
  } catch (e) {
    if (!(e instanceof IaiError)) console.error('處理失敗：', e.message);
    res.write(JSON.stringify({ error: e instanceof IaiError ? e.message : '處理中斷，請再說一次', code: e.code }) + '\n');
  }
  res.end();
}

function json(res, status, body) {
  res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' });
  res.end(JSON.stringify(body));
}

async function issueToken(res) {
  const key = (await config()).SONIOX_API_KEY;
  if (!key) return json(res, 503, { code: 'no_key', message: '尚未設定 Soniox 金鑰' });
  let r;
  try {
    r = await fetch('https://api.soniox.com/v1/auth/temporary-api-key', {
      method: 'POST',
      headers: { authorization: `Bearer ${key}`, 'content-type': 'application/json' },
      body: JSON.stringify({
        usage_type: 'transcribe_websocket',
        expires_in_seconds: 60,
        single_use: true,
        max_session_duration_seconds: 7200,
      }),
      signal: AbortSignal.timeout(10_000),
    });
  } catch {
    return json(res, 502, { code: 'network', message: '連不上 Soniox，請檢查網路' });
  }
  if (r.ok) return json(res, 200, { token: (await r.json()).api_key });
  console.error(`Soniox 拒絕核發憑證：HTTP ${r.status}`);
  if (r.status === 401 || r.status === 403) {
    return json(res, 502, { code: 'bad_key', message: 'Soniox 不接受這組金鑰，請檢查 .env 與金鑰權限' });
  }
  return json(res, 502, { code: 'upstream', message: `Soniox 暫時無法使用（${r.status}）` });
}

createServer(async (req, res) => {
  try {
    // 擋掉其他網站借用這個本機伺服器取得憑證。
    const hosts = [`localhost:${PORT}`, `127.0.0.1:${PORT}`];
    if (!hosts.includes(req.headers.host)) return json(res, 403, { message: 'Forbidden' });
    const path = req.url.split('?')[0];

    if (path === '/api/status' && req.method === 'GET') {
      const cfg = await config();
      return json(res, 200, { provider: cfg.PROVIDER, hasKey: Boolean(cfg.PROVIDER === 'iai' ? cfg.IAI_API_KEY : cfg.SONIOX_API_KEY) });
    }
    if (['/api/token', '/api/translate', '/api/chat'].includes(path) && req.method === 'POST') {
      if (!hosts.some((h) => req.headers.origin === `http://${h}`)) return json(res, 403, { message: 'Forbidden' });
      if (path === '/api/token') return await issueToken(res);
      const language = new URL(req.url, 'http://localhost').searchParams.get('language');
      return await handleSpeech(req, res, ['zh', 'pl'].includes(language) ? language : '', path === '/api/chat');
    }
    const file = req.method === 'GET' && Object.hasOwn(FILES, path) && FILES[path];
    if (!file) return json(res, 404, { message: 'Not found' });
    const body = await readFile(at(file[0]));
    res.writeHead(200, { 'content-type': `${file[1]}; charset=utf-8`, 'cache-control': 'no-cache' });
    res.end(body);
  } catch (e) {
    console.error(e);
    if (!res.headersSent) json(res, 500, { message: '伺服器發生錯誤' });
  }
}).listen(PORT, '127.0.0.1', () => console.log(`波蘭文翻譯助手：http://localhost:${PORT}`));
