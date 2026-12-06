'use strict';

/* isVisitorDirected は (1) 呼びかけ語が地域・国・文化語に直結したもの、
   (2) 地域・国・文化をひとまとめにした比較の言い回し、だけを落とす。
   複合語・固有名詞・対象の説明や、目の前の場所についての質問は落とさない。 */

const test = require('node:test');
const assert = require('node:assert/strict');
const engine = require('../engine/ask-engine.js');

const shouldKeep = {
  ja: [
    '西洋梨は、どんな果物ですか？',
    'この西洋骨董は何ですか？',
    'この西洋料理店の看板は、何と書いてありますか？',
    '海外旅行用のこの箱は何ですか？',
    '海外産の素材は何ですか？',
    '海外製のこの箱は、何に使いますか？',
    'この西洋風の庭は、いつ造られましたか？',
    'このアジア雑貨は、何でできていますか？',
    'この地域の名物は何ですか？',
    'この国宝の器は、いつ作られましたか？',
  ],
  en: [
    'What is a Western blot?',
    'Is this a Western Union office?',
    'Is this clock set to Eastern Standard Time?',
    'Is this wine from the West Coast?',
    'You can see this area from here — what is it?',
    'Why do you turn the tea bowl before drinking?',
    'Where do you offer the coin?',
  ],
  zh: [
    '西方快餐店这个店名是什么意思？',
    '这是国外产的材料吗？',
    '你在这个地方看到的这个东西是什么？',
    '你在这里可以买到这个吗？',
    '这条路是东西方向的吗？',
  ],
  ko: [
    '서양배는 어떤 과일인가요?',
    '이 해외 직구 상품은 무엇인가요?',
    '이 동양화는 언제 그려졌나요?',
    '이 지역의 이 건물은 무엇인가요?',
    '이 곰은 너무 작지 않나요?',
    '이 서양과자는 무엇으로 만들었나요?',
  ],
};

const shouldDrop = {
  ja: [
    // (1) 呼びかけ＋地域語の直結
    'あなたの国のカフェでは、秋をどう飾りますか？',
    'お住まいの地域にも、似たものはありますか？',
    'あなたの住む街にも、こういう店はありますか？',
    '君の国では、これをどう呼びますか？',
    // (2) まとめた比較
    '欧米と比べて、何が違いますか？',
    '日本と海外の違いは何ですか？',
    '東洋と西洋では、器の形がどう違いますか？',
    'アジアでは、このような置物はありますか？',
  ],
  en: [
    'How do cafes decorate in your country?',
    'Is this popular in your hometown?',
    'Do they have this where you come from?',
    'Is this different compared to Western shrines?',
    'Do you have this in your country?',
    'How do East and West differ here?',
    'Is it cheaper here than abroad?',
  ],
  zh: [
    '你家乡有类似的东西吗？',
    '在你所在的城市，也有这种店吗？',
    '您那边会这样装饰吗？',
    '在西方，人们会这样做吗？',
    '与国外相比，这个有什么不同？',
    '欧美和日本的秋季装饰有什么不同？',
    '东西方的茶具有什么区别？',
  ],
  ko: [
    '당신이 사는 곳에도 이런 것이 있나요?',
    '여러분의 나라에서는 이것을 어떻게 부르나요?',
    '당신 고장에도 이런 과자가 있나요?',
    '서양에서는 이런 장식을 하나요?',
    '외국과 비교해 무엇이 다른가요?',
    '동양과 서양의 찻잔은 어떻게 다른가요?',
  ],
};

test('isVisitorDirected keeps compounds, names, object descriptions and the place in front of the visitor', () => {
  for (const [lang, list] of Object.entries(shouldKeep)) {
    list.forEach((s) => {
      assert.equal(engine.isVisitorDirected(s, lang), false, lang + ': ' + s);
      assert.equal(engine.isVisitorDirected(s), false, 'no lang: ' + s);
    });
  }
});

test('isVisitorDirected drops address+place phrases and lumped comparisons in four languages', () => {
  for (const [lang, list] of Object.entries(shouldDrop)) {
    assert.ok(list.length >= 2, lang);
    list.forEach((s) => {
      assert.equal(engine.isVisitorDirected(s, lang), true, lang + ': ' + s);
      assert.equal(engine.isVisitorDirected(s), true, 'no lang: ' + s);
    });
  }
});

test('isVisitorDirected is false for empty input', () => {
  assert.equal(engine.isVisitorDirected(''), false);
  assert.equal(engine.isVisitorDirected('   '), false);
  assert.equal(engine.isVisitorDirected(null), false);
  assert.equal(engine.isVisitorDirected(undefined), false);
});

/* 2026-12 改訂: 明らかな文の形だけを、言語ごとに落とす。 */
const mustKeep = {
  ja: ['このお店は、お客さんが地元の人ばかりですか？', 'お客様が国産の材料を選べますか？', '西洋梨のタルトですか？', '国宝の茶碗は何ですか？'],
  en: [
    'Can I take this carved bear back home on the plane?',
    'Is this tea exported to other countries?',
    'Is this hall older than the East Hall?',
    'Why is the West Coast roll named so?',
    'Is this a Western blot?',
  ],
  zh: ['这个东西方便带走吗？', '这东西方形的部分是什么？', '这里买东西方便吗？', '你在这个地方可以拍照吗？', '西方快餐店的招牌写着什么？'],
  ko: ['부산 서구에는 이런 가게가 많나요?', '서구와 중구 경계에 있나요?', '이 차에 서양인삼이 들어 있나요?', '서양배로 만든 건가요?'],
};
const mustDrop = {
  ja: ['あなたの国ではこれを食べますか？', '欧米と比べてどう違いますか？', 'お住まいの地域にもありますか？', '日本と海外の違いは何ですか？', '西洋では、どう飾りますか？'],
  en: [
    'Do you have this in your country?',
    'What do people in your country eat for breakfast?',
    'Where are you from?',
    'How is this different from Western cafes?',
    'Is this common in the West?',
    'Is this common in Western countries?',
    'Is it sold where you live?',
    'Is it sold where you’re from?',
    "Is it sold where you're from?",
  ],
  zh: ['你们国家也有吗？', '你们那里有这个吗？', '和西方相比有什么不同？', '在西方，人们会这样吃吗？'],
  ko: ['당신 나라에서는 어떻게 먹나요?', '당신의 나라에도 있나요?', '서양에서는 어떻게 먹나요?', '서양과 비교하면 어떻게 다른가요?'],
};
/* 曖昧なものはフィルタで扱わない（プロンプトと人が確かめた問いで防ぐ）。落とさないことを許容する。 */
const allowedToPass = {
  ja: ['お国ではどう呼びますか？', '海外でも買えますか？'],
  en: ['Do foreigners like this?'],
  zh: ['你们当地有类似的吗？'],
  ko: ['다른 나라에도 이런 게 있나요?'],
};
/* 旧方針では落としていたが、単語寄りの一致なので新方針では落とさない（drop→keep）。 */
const formerlyDropped = {
  en: ['Do Western cafes decorate for autumn like this?', 'Do people in other countries use this?', 'Do Asian cafes do this?', 'abroad?'],
};

test('new policy: must-keep questions pass in their own language and with no lang', () => {
  for (const [lang, list] of Object.entries(mustKeep)) {
    list.forEach((s) => {
      assert.equal(engine.isVisitorDirected(s, lang), false, lang + ': ' + s);
      assert.equal(engine.isVisitorDirected(s), false, 'no lang: ' + s);
    });
  }
  for (const [lang, list] of Object.entries(formerlyDropped)) {
    list.forEach((s) => assert.equal(engine.isVisitorDirected(s, lang), false, 'drop→keep ' + lang + ': ' + s));
  }
});

test('new policy: must-drop sentence forms are caught in their own language', () => {
  for (const [lang, list] of Object.entries(mustDrop)) {
    list.forEach((s) => {
      assert.equal(engine.isVisitorDirected(s, lang), true, lang + ': ' + s);
      assert.equal(engine.isVisitorDirected(s), true, 'no lang: ' + s);
    });
  }
});

test('ambiguous questions are left to the prompt (passing is allowed, the call does not throw)', () => {
  for (const [lang, list] of Object.entries(allowedToPass)) {
    list.forEach((s) => assert.equal(typeof engine.isVisitorDirected(s, lang), 'boolean', lang + ': ' + s));
  }
});

test('each language uses only its own patterns', () => {
  // zh の文を ja/en/ko のパターンでは判定しない
  assert.equal(engine.isVisitorDirected('你们国家也有吗？', 'ja'), false);
  assert.equal(engine.isVisitorDirected('你们国家也有吗？', 'en'), false);
  assert.equal(engine.isVisitorDirected('Where are you from?', 'zh'), false);
  assert.equal(engine.isVisitorDirected('서양에서는 어떻게 먹나요?', 'ja'), false);
});

test('chipIsVisitorDirected judges only the text shown in the screen language', () => {
  const chip = { q: 'What is on top?', q_ja: '上には何がのっていますか？', q_zh: '你们国家也有吗？', q_ko: '위에는 무엇이 있나요?' };
  assert.equal(engine.chipIsVisitorDirected(chip, 'ja'), false);
  assert.equal(engine.chipIsVisitorDirected(chip, 'en'), false);
  assert.equal(engine.chipIsVisitorDirected(chip, 'ko'), false);
  assert.equal(engine.chipIsVisitorDirected(chip, 'zh'), true);
  // 画面言語の欄が英語の写しなら、英語として判定する
  const fallback = { q: 'Do you have this in your country?', q_ja: 'これは何ですか？', q_zh: 'Do you have this in your country?', q_ko: 'Do you have this in your country?' };
  assert.equal(engine.chipIsVisitorDirected(fallback, 'zh'), true);
  assert.equal(engine.chipIsVisitorDirected(fallback, 'ja'), false);
  // lang を省くと各欄をそれぞれの言語で判定する（後方互換）
  assert.equal(engine.chipIsVisitorDirected(chip), true);
  // normalizeAskResult は lang を受け取ると、その画面のチップだけを判定する
  const raw = { next_questions: [chip, { q: 'B?', q_ja: 'い？' }] };
  assert.equal(engine.normalizeAskResult(raw, { lang: 'ja' }).chips[0].q_ja, '上には何がのっていますか？');
  assert.notEqual(engine.normalizeAskResult(raw, { lang: 'zh' }).chips[0].q_ja, '上には何がのっていますか？');
});

test('guardHooks replaces a visitor-directed hook in each language with that language', () => {
  const r = {
    curiosity_hook: 'How do cafes decorate in your country?',
    curiosity_hook_ja: 'あなたの国ではカフェをどう飾りますか？',
    curiosity_hook_zh: '这个南瓜是用什么做的？',
    curiosity_hook_ko: '당신의 나라에도 있나요?',
    cultural_gap: 'x',
  };
  const g = engine.guardHooks(r, 'かぼちゃ');
  assert.equal(g.curiosity_hook, 'What is “かぼちゃ”?');
  assert.equal(g.curiosity_hook_ja, '「かぼちゃ」は何ですか？');
  assert.equal(g.curiosity_hook_zh, '这个南瓜是用什么做的？');
  assert.equal(g.curiosity_hook_ko, '‘かぼちゃ’, 이것은 무엇인가요?');
  assert.equal(g.cultural_gap, 'x');
  assert.equal(r.curiosity_hook, 'How do cafes decorate in your country?', 'the original result is not changed');
});

/* 古い iOS Safari（16.4 未満）は後読みで SyntaxError になり、ファイル全体が読めなくなる。 */
test('no published script or page uses regex lookbehind', () => {
  const fs = require('node:fs');
  const path = require('node:path');
  const root = path.join(__dirname, '..');
  const skip = new Set(['test', 'node_modules', '.git']);
  const found = [];
  (function walk(dir) {
    fs.readdirSync(dir, { withFileTypes: true }).forEach((d) => {
      if (skip.has(d.name)) return;
      const full = path.join(dir, d.name);
      if (d.isDirectory()) return walk(full);
      if (!/\.(?:js|mjs|html)$/.test(d.name)) return;
      const src = fs.readFileSync(full, 'utf8');
      if (/\(\?<[=!]/.test(src)) found.push(path.relative(root, full));
    });
  })(root);
  assert.ok(found.length === 0, 'lookbehind in: ' + found.join(', '));
});
