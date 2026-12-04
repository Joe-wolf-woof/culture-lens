import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { test } from 'node:test';

const require = createRequire(import.meta.url);
const engine = require('../engine/ask-engine.js');
const copy = require('../ask-copy.js');
const config = require('../ai-config.js');

test('default call mode stays direct', () => {
  assert.equal(config.current().mode, 'direct');
  assert.equal(config.DEFAULTS.mode, 'direct');
  assert.equal(config.DEFAULTS.proxyBase, '');
});

test('follow-up turns do not attach the image', () => {
  const built = engine.buildAskParts({
    question: 'なぜ甘辛いのですか？',
    lang: 'ja',
    depth: 2,
    frame: { mimeType: 'image/jpeg', data: 'NOT_IN_PROMPT_OR_PARTS' },
    priorText: 'shrimp tempura over rice',
    registeredText: '【登録情報】天丼',
  });
  assert.equal(built.parts.length, 1);
  assert.equal(JSON.stringify(built.parts).includes('NOT_IN_PROMPT_OR_PARTS'), false);
  assert.equal(JSON.stringify(built.parts).includes('inline_data'), false);
  assert.match(built.parts[0].text, /登録情報/);
  assert.match(built.parts[0].text, /画像は再送しない/);
});

test('the first question can include one image and prefers registered notes', () => {
  const spot = {
    content: {
      ja: { title: '天丼', extended_translation: '海老をご飯にのせた丼', tags: [{ title: '天丼', description: '丼', why_it_matters: '江戸' }] },
      en: { title: 'Tendon', extended_translation: 'Tempura over rice' },
    },
    practical: { price: { amount: 1800, currency: 'JPY' } },
  };
  const registered = engine.buildRegisteredText(spot);
  assert.match(registered, /天丼/);
  assert.match(registered, /1800/);
  const built = engine.buildAskParts({
    question: 'これは何？',
    lang: 'en',
    depth: 1,
    frame: { mimeType: 'image/jpeg', data: 'abc' },
    registeredText: registered,
  });
  assert.equal(built.parts.length, 2);
  assert.equal(built.parts[1].inline_data.data, 'abc');
  assert.equal(built.hadRegistered, true);
});

test('chips cap at 3 and a single legacy question still counts', () => {
  const many = engine.normalizeAskResult({
    answer: 'a',
    answer_ja: 'あ',
    next_questions: [
      { q: '1', q_ja: '一' },
      { q: '2', q_ja: '二' },
      { q: '3', q_ja: '三' },
      { q: '4', q_ja: '四' },
    ],
    grounding: 'registered',
  }, { hadRegistered: true, source: 'gemini (test)' });
  assert.equal(many.chips.length, 3);
  assert.equal(many.grounding, 'registered');
  const legacy = engine.normalizeAskResult({
    next_question: 'Why?',
    next_question_ja: 'なぜ？',
    grounding: 'registered',
  }, { hadRegistered: false });
  assert.equal(legacy.chips.length, 1);
  assert.equal(legacy.grounding, 'ai');
});

test('zh and ko fall back to English answers', () => {
  assert.equal(engine.answerLang('zh'), 'en');
  assert.equal(engine.answerLang('ko'), 'en');
  assert.equal(engine.answerLang('ja'), 'ja');
  const built = engine.buildAskParts({ question: '这是什么？', lang: 'zh', depth: 1 });
  assert.match(built.parts[0].text, /英語で書く/);
});

test('demo answers differ by question and are marked as examples', () => {
  const a = engine.demoAnswer('なぜ天丼は、丼ひとつで食べるようになったのでしょうか？');
  const b = engine.demoAnswer('天丼のタレは、なぜ甘辛いのですか？');
  const c = engine.demoAnswer('これは何に使うものですか？');
  assert.notEqual(a.answer_ja, b.answer_ja);
  assert.notEqual(a.answer_ja, c.answer_ja);
  assert.equal(a.source, 'demo');
  assert.equal(b.source, 'demo');
  assert.ok(a.next_questions.length >= 2 && a.next_questions.length <= 3);
  const tendonQ = 'なぜ天丼は、丼ひとつで食べるようになったのでしょうか？';
  const level1 = engine.demoAnswer(tendonQ, 1);
  const level2 = engine.demoAnswer(tendonQ, 2);
  assert.notEqual(level1.next_questions[0].q_ja, level2.next_questions[0].q_ja);
  const sauce1 = engine.demoAnswer('天丼のタレは、なぜ甘辛いのですか？', 1);
  assert.notEqual(level1.next_questions[0].q_ja, sauce1.next_questions[0].q_ja);
});

test('long edge scales down to about 1024 and leaves smaller frames alone', () => {
  assert.deepEqual(engine.downscaleDimensions(2000, 1000, 1024), { width: 1024, height: 512, scale: 1024 / 2000 });
  assert.deepEqual(engine.downscaleDimensions(960, 720, 1024).scale, 1);
});

test('ask deadline and output cap are tighter than the translation engine', () => {
  assert.ok(engine.OVERALL_DEADLINE_MS < 45000);
  assert.equal(engine.MAX_OUT, 1024);
  assert.equal(engine.LONG_EDGE, 1024);
});

test('the three limit messages match the approved wording', () => {
  assert.equal(copy.limitMessage('SHOP_DAILY_CAP', 'ja').text, '本日はこのお店のAI質問サービスが混み合っているため、ご利用いただけません。翻訳はこのまま表示されます。');
  assert.equal(copy.limitMessage('SHOP_DAILY_CAP', 'en').text, "AI questions are busy at this venue today, so they're unavailable right now. Your translation stays on screen.");
  assert.equal(copy.limitMessage('SHOP_DAILY_CAP', 'zh').text, copy.limitMessage('SHOP_DAILY_CAP', 'en').text);
  assert.equal(copy.limitMessage('SESSION_CAP', 'ja').text, 'たくさんのご質問ありがとうございます。しばらくしてからもう一度お試しください。');
  assert.equal(copy.limitMessage('SESSION_CAP', 'en').text, 'Thanks for all your questions! Please try again in a little while.');
  assert.equal(copy.limitMessage('IP_RATE_LIMIT', 'ja').text, '少し待ってからもう一度お試しください。');
  assert.equal(copy.limitMessage('IP_RATE_LIMIT', 'en').text, 'Please wait a moment and try again.');
  assert.equal(copy.limitMessage('SHOP_DAILY_CAP', 'ja').staff, true);
  assert.equal(copy.limitMessage('DEPTH_CAP', 'ja'), null);
  assert.equal(copy.t('ja', 'staff_ja'), 'これについて教えてください');
  assert.equal(copy.t('en', 'staff_en'), 'Could you tell me about this?');
  assert.match(copy.t('ja', 'notice_proxy'), /中継/);
  assert.match(copy.t('ja', 'notice_proxy'), /保存しません/);
  assert.match(copy.t('en', 'notice_direct'), /not saved on this device/);
});
