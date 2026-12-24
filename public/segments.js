// 把 Soniox 的 token 串流整理成一句一句的對話。
// 每句：{ id, lang: 說話者語言, original, translation, done }

const CONTROL = new Set(['<end>', '<fin>']);

export class Transcript {
  #segments = [];
  #nextId = 1;

  /** 套用一則回應；回傳要顯示的句子，以及這次剛說完的句子。 */
  apply(tokens) {
    const finished = [];
    for (const t of tokens) if (t.is_final) this.#add(this.#segments, t, finished);

    // 未定稿的 token 每次都會整批重送，所以只疊在副本上。
    const view = this.#segments.map((s) => ({ ...s }));
    const savedId = this.#nextId;
    for (const t of tokens) if (!t.is_final) this.#add(view, t, []);
    this.#nextId = savedId;
    return { view, finished };
  }

  /** 連線中斷或停止時，把還沒結束的句子收尾。 */
  close() {
    const finished = [];
    this.#closeAll(this.#segments, finished);
    return { view: this.#segments.map((s) => ({ ...s })), finished };
  }

  #closeAll(list, finished) {
    for (const s of list) {
      if (s.done) continue;
      s.done = true;
      finished.push({ ...s });
    }
  }

  #add(list, token, finished) {
    if (CONTROL.has(token.text)) return this.#closeAll(list, finished);

    if (token.translation_status === 'translation') {
      // 換人說話時，前一句的譯文可能較晚到，要接回原本那句。
      const source = token.source_language;
      const target = list.findLast((s) => !source || s.lang === source);
      if (target) target.translation += token.text;
      return;
    }

    let seg = list.at(-1);
    const lang = token.language || seg?.lang || 'pl';
    if (!seg || seg.done || seg.lang !== lang) {
      if (!token.text.trim()) return;
      seg = { id: this.#nextId++, lang, original: '', translation: '', done: false };
      list.push(seg);
    }
    seg.original += token.text;
  }
}
