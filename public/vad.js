// 依音量把連續的 100ms PCM 切成一句一句。
const PRE = 3;        // 開口前多留 300ms，避免吃字
const START = 2;      // 連續 200ms 有聲音才算開口
const SILENCE = 8;    // 停頓 800ms 算說完
const MAX = 250;      // 單句最長 25 秒
const MIN_VOICED = 1; // 至少 100ms 有人聲，敲鍵盤、呼吸聲就不送出

/** 人聲有規律的音高（70–400 Hz）；用自相關判斷，雜音不會有明顯週期。 */
export function isVoiced(pcm, rate = 16000) {
  // 降到 8 kHz 就足以判斷音高，計算量小很多。
  const n = pcm.length >> 1;
  const x = new Float32Array(n);
  let mean = 0;
  for (let i = 0; i < n; i++) mean += x[i] = (pcm[2 * i] + pcm[2 * i + 1]) / 2;
  mean /= n;
  for (let i = 0; i < n; i++) x[i] -= mean;
  const half = rate / 2;
  for (let lag = Math.floor(half / 400); lag <= half / 70; lag++) {
    let ab = 0, aa = 0, bb = 0;
    for (let i = 0; i + lag < n; i++) {
      ab += x[i] * x[i + lag]; aa += x[i] ** 2; bb += x[i + lag] ** 2;
    }
    if (aa > 0 && bb > 0 && ab / Math.sqrt(aa * bb) > 0.5) return true;
  }
  return false;
}

export class Vad {
  #noise = 0.004;
  #pre = [];
  #speech = null;
  #loud = 0;
  #quiet = 0;
  #peak = 0;   // 這句話的音量；麥克風會自動放大背景聲，所以要和說話聲相比
  #voiced = 0; // 夠大聲而且有音高的包數；微弱的背景嗡嗡聲不算

  get active() { return this.#speech !== null; }

  /** 傳入一包 Int16Array；一句說完時回傳整句，否則回傳 null。 */
  push(pcm) {
    let sum = 0;
    for (const x of pcm) sum += (x / 32768) ** 2;
    const rms = Math.sqrt(sum / pcm.length);
    const floor = Math.min(0.03, Math.max(0.01, this.#noise * 3));
    const loud = rms > (this.#speech ? Math.max(floor, this.#peak * 0.2) : floor);

    if (!this.#speech) {
      if (!loud) this.#noise = this.#noise * 0.95 + rms * 0.05;
      else this.#noise = Math.min(this.#noise * 1.02, 0.05); // 持續噪音會慢慢被當成背景
      this.#pre.push(pcm);
      if (this.#pre.length > PRE + START) this.#pre.shift();
      this.#loud = loud ? this.#loud + 1 : 0;
      if (this.#loud >= START) {
        this.#speech = this.#pre;
        this.#pre = [];
        this.#quiet = 0;
        this.#peak = rms;
        this.#voiced = this.#speech.slice(-START).filter((p) => isVoiced(p)).length;
      }
      return null;
    }
    this.#speech.push(pcm);
    this.#peak = Math.max(rms, this.#peak * 0.99);
    this.#quiet = loud ? 0 : this.#quiet + 1;
    if (loud && this.#voiced < MIN_VOICED && isVoiced(pcm)) this.#voiced++;
    return this.#quiet >= SILENCE || this.#speech.length >= MAX ? this.flush() : null;
  }

  flush() {
    const parts = this.#voiced >= MIN_VOICED ? this.#speech : null;
    this.reset();
    if (!parts) return null;
    const out = new Int16Array(parts.reduce((n, p) => n + p.length, 0));
    let at = 0;
    for (const p of parts) { out.set(p, at); at += p.length; }
    return out;
  }

  reset() {
    this.#speech = null;
    this.#pre = [];
    this.#loud = this.#quiet = this.#peak = this.#voiced = 0;
  }
}

export function toWav(pcm, rate = 16000) {
  const v = new DataView(new ArrayBuffer(44 + pcm.length * 2));
  const str = (at, s) => [...s].forEach((c, i) => v.setUint8(at + i, c.charCodeAt(0)));
  str(0, 'RIFF'); v.setUint32(4, 36 + pcm.length * 2, true); str(8, 'WAVEfmt ');
  v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true);
  v.setUint32(24, rate, true); v.setUint32(28, rate * 2, true);
  v.setUint16(32, 2, true); v.setUint16(34, 16, true);
  str(36, 'data'); v.setUint32(40, pcm.length * 2, true);
  pcm.forEach((x, i) => v.setInt16(44 + i * 2, x, true));
  return v.buffer;
}
