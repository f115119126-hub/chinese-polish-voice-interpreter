// 沒有金鑰時的示範：假的 token 串流，走和正式版相同的顯示與朗讀流程。
const LINES = [
  ['pl', 'Dzień dobry! W czym mogę pomóc?', '您好！有什麼可以幫您的嗎？'],
  ['zh', '你好，請問火車站怎麼走？', 'Dzień dobry, jak dojść do dworca kolejowego?'],
  ['pl', 'Proszę iść prosto, a potem skręcić w lewo.', '请直走，然后左转。'],
];
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

export async function playDemo(onTokens, isActive, isSpeaking) {
  for (const [lang, original, translation] of LINES) {
    const o = { translation_status: 'original', language: lang };
    const t = { translation_status: 'translation', language: lang === 'pl' ? 'zh' : 'pl', source_language: lang };
    for (let i = 1; i <= 10; i++) {
      if (!isActive()) return;
      const part = (s, k) => s.slice(0, Math.ceil((s.length * Math.max(0, k)) / 10));
      onTokens([{ ...o, text: part(original, i) }, { ...t, text: part(translation, i - 3) }]);
      await wait(130);
    }
    if (!isActive()) return;
    onTokens([
      { ...o, text: original, is_final: true },
      { ...t, text: translation, is_final: true },
      { text: '<end>', is_final: true },
    ]);
    await wait(700);
    for (let i = 0; i < 80 && isActive() && isSpeaking(); i++) await wait(100);
  }
}
