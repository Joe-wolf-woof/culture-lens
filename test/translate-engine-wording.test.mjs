import assert from 'node:assert/strict';
import test from 'node:test';
import { EXTENDED_TRANSLATION_PROMPT, MOCK_RESULT, buildPrompt } from '../engine/translate-engine.js';

const bear = MOCK_RESULT.tags.find((tag) => tag.title === 'Carved-bear souvenir');

test('the carved-bear pin hedges who carved it, in en, zh, and ko', () => {
  assert.equal(
    bear.description,
    'In Yakumo, said to be one of the places it began, the bears are said to have been carved by farmers as winter work.',
  );
  assert.equal(bear.description.includes('farmers carved bears as winter work'), false);
  assert.equal(
    bear.description_zh,
    '在被认为是起源地之一的八云，据说雕熊是农家冬天的副业。',
  );
  assert.equal(bear.description_zh.includes('雕熊是农家冬天的副业。') && !bear.description_zh.includes('据说'), false);
  assert.equal(
    bear.description_ko,
    '시작된 곳 가운데 하나로 알려진 야쿠모에서는 농가가 겨울 부업으로 깎았다고 알려져 있다.',
  );
  assert.equal(bear.description_ko.includes('。'), false);
  assert.equal(bear.description_ko.endsWith('.'), true);
  assert.equal(bear.description_ja.includes('とされる'), true);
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
