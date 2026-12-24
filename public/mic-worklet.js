// 麥克風 Float32 → 16-bit PCM，每 100ms 送出一包。
class MicProcessor extends AudioWorkletProcessor {
  constructor() {
    super();
    this.buf = new Int16Array(Math.round(sampleRate / 10));
    this.n = 0;
  }
  process([input]) {
    const ch = input[0];
    if (!ch) return true;
    for (const x of ch) {
      this.buf[this.n++] = Math.max(-1, Math.min(1, x)) * 32767;
      if (this.n === this.buf.length) {
        this.port.postMessage(this.buf.slice().buffer);
        this.n = 0;
      }
    }
    return true;
  }
}
registerProcessor('mic', MicProcessor);
