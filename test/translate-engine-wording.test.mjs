import assert from 'node:assert/strict';
import test from 'node:test';
import { EXTENDED_TRANSLATION_PROMPT, MOCK_RESULT, buildPrompt } from '../engine/translate-engine.js';

/* 木彫り熊の見本のタグは写真に写っているもの（木彫りの熊・ホクレンのマーク・障子）だけ。
   以前の「Carved-bear souvenir」タグにあった八雲の由来（だれが彫ったか）は、写真から見えないのでタグから外した
   （由来は extended_translation 側にそのまま残る）。ここでは「言い切りすぎない」を、
   (1) 見えないことの言い切りがタグに戻っていない、(2) 背景を述べる why_it_matters は4言語とも伝聞・推量の形、
   (3) ko は句点に「。」を使わない、で確かめる。 */
const byTitle = (title) => MOCK_RESULT.tags.find((tag) => tag.title === title);
const HEDGE = {
  '': /\b(said|thought)\b/,
  _ja: /(とされる|と考えられる)/,
  _zh: /(一般认为|据说)/,
  _ko: /(알려져|여겨지|한다고|다고 한다|이라고 한다)/,
};

test('the carved-bear pins hedge background claims in en, ja, zh, and ko', () => {
  const tags = ['Carved wooden bear', 'Hokuren mark', 'Shoji screen'].map(byTitle);
  tags.forEach((tag) => assert.ok(tag, 'bear tag missing'));
  for (const tag of tags) {
    for (const [suffix, re] of Object.entries(HEDGE)) {
      const why = tag['why_it_matters' + suffix];
      assert.match(why, re, tag.title + ' why_it_matters' + suffix + ': ' + why);
    }
    assert.equal(tag.description_ko.includes('。'), false);
    assert.equal(tag.description_ko.endsWith('.'), true);
  }
  // 写真から見えない由来の言い切りをタグに戻さない
  for (const tag of MOCK_RESULT.tags) {
    for (const suffix of ['', '_ja', '_zh', '_ko']) {
      const text = tag['description' + suffix] + tag['why_it_matters' + suffix];
      assert.equal(/Yakumo|八雲|八云|야쿠모/.test(text), false, tag.title + suffix + ': ' + text);
      assert.equal(text.includes('farmers carved bears as winter work'), false);
    }
  }
  // ホクレンのマークの意味は写真だけでは決めない
  const mark = byTitle('Hokuren mark');
  assert.equal(mark.why_it_matters_ja.includes('この写真だけではどちらとも言えない'), true);
});

test('caption prompts keep the JSON fields and state the visible-object rules', () => {
  const rules = [
    '見えているものを書く',
    '常連',
    '隠れ家',
    '一般的に',
    '〜とされる',
    '国や地域を主語にしない。誤解されやすい点を、日本の側から説明する。',
    '来訪者自身の国や地域',
    '大げさな比喩',
  ];
  for (const lang of ['en', 'ja', 'zh', 'ko']) {
    const prompt = buildPrompt('これは熊の木彫りです', lang);
    for (const rule of rules) assert.equal(prompt.includes(rule), true, lang + ' missing ' + rule);
    assert.equal(prompt.includes('"extended_translation"'), true);
    assert.equal(prompt.includes('"why_it_matters"'), true);
    assert.equal(prompt.includes('"curiosity_hook"'), true);
    assert.equal(prompt.includes('"cultural_gap"'), true);
  }
  assert.equal(EXTENDED_TRANSLATION_PROMPT.includes('"literal_translation_ja"'), true);
  assert.equal(buildPrompt('', 'zh').includes('literal_translation_ja'), false);
  assert.equal(buildPrompt('', 'en'), buildPrompt('', 'ja'));
});

test('the caption rule about intent and menu contents reads clearly in every prompt', () => {
  const broken = '雰囲気を事実として、メニューの中身を、書いてはならない。';
  const fixed = '店や店主の意図、客層（常連、隠れ家など）、雰囲気を事実として言い切らない。'
    + 'この店のメニューに何があるかも、写真から確認できない限り断定しない。';
  for (const lang of ['en', 'ja', 'zh', 'ko']) {
    const prompt = buildPrompt('', lang);
    assert.equal(prompt.includes(broken), false, lang);
    assert.equal(prompt.includes('メニューの中身'), false, lang);
    assert.equal(prompt.includes(fixed), true, lang);
    assert.equal(prompt.includes('- 見えているものを書く。'), true, lang);
  }
});
