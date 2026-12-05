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
    'Do people in other countries use this?',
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
    list.forEach((s) => assert.equal(engine.isVisitorDirected(s), false, lang + ': ' + s));
  }
});

test('isVisitorDirected drops address+place phrases and lumped comparisons in four languages', () => {
  for (const [lang, list] of Object.entries(shouldDrop)) {
    assert.ok(list.length >= 2, lang);
    list.forEach((s) => assert.equal(engine.isVisitorDirected(s), true, lang + ': ' + s));
  }
});

test('isVisitorDirected is false for empty input', () => {
  assert.equal(engine.isVisitorDirected(''), false);
  assert.equal(engine.isVisitorDirected('   '), false);
  assert.equal(engine.isVisitorDirected(null), false);
  assert.equal(engine.isVisitorDirected(undefined), false);
});
