'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const engine = require('../engine/ask-engine.js');

const root = path.join(__dirname, '..');
const translate = () => import('../engine/translate-engine.js');

test('prompts ask for a concrete question about the object, not a lumped or visitor-directed one', async () => {
  const { EXTENDED_TRANSLATION_PROMPT, buildPrompt } = await translate();
  const prompts = [EXTENDED_TRANSLATION_PROMPT, buildPrompt('', 'zh'), buildPrompt('', 'ko'), buildPrompt('', 'en')];
  for (const p of prompts) {
    assert.ok(p.includes('見えている対象そのものについての具体的な問い'), 'concrete question');
    assert.ok(p.includes('それが何か／どう作られ・使われるか／なぜその形・見た目'), 'three kinds');
    assert.ok(p.includes('ひとまとめにした比較の問い'), 'no lumping');
    assert.ok(p.includes('来訪者に問い返す形'), 'no turning back to the visitor');
    assert.ok(p.includes('悪い例: 「あなたの地域のカフェでは、季節の移り変わりをどう取り入れていますか？」'));
    assert.ok(p.includes('良い例: 「この手編みのかぼちゃは、何でできていますか？」'));
    assert.ok(p.includes('広い東西比較にはしない。問いの形にはしない。'));
  }
  const ask = engine.buildAskParts({ question: 'これは何？', lang: 'ja' }).parts[0].text;
  assert.ok(ask.includes('それが何か／どう作られ・使われるか／なぜその形・見た目か、のいずれかを具体的に尋ねる'));
  assert.ok(ask.includes('ひとまとめにした比較の問い'));
  assert.ok(ask.includes('来訪者への問い返し'));
  ['あなたの地域では', 'in your region', '在你的国家', '당신의 지역에서는'].forEach((s) => assert.ok(ask.includes(s), s));
});

test('isVisitorDirected catches visitor-directed and lumped questions in four languages', () => {
  const bad = [
    'あなたの地域のカフェでは、どのような季節の移り変わりが見られますか？',
    'あなたの国では、お土産に何を買いますか？',
    'お客様の地元にも、似たお菓子はありますか？',
    '西洋と日本では、秋の飾り方がどう違いますか？',
    '海外では、このような置物はありますか？',
    'In your region, how do cafes show the seasons?',
    'Is there something like this where you live?',
    'How is this different in the West?',
    'Do Western cafes decorate for autumn like this?',
    '你们那里的咖啡馆，会怎样表现季节变化？',
    '在你的国家，有类似的东西吗？',
    '西方和日本的秋季装饰有什么不同？',
    '당신의 지역 카페에서는 계절을 어떻게 보여주나요?',
    '너의 고향에도 이런 것이 있나요?',
    '서양과 일본의 가을 장식은 어떻게 다른가요?',
  ];
  bad.forEach((s) => assert.equal(engine.isVisitorDirected(s), true, s));
  const good = [
    'この手編みのかぼちゃは、何でできていますか？',
    'この熊は、なぜ鮭をくわえているのですか？',
    'What is this pumpkin made of?',
    'Why do you turn the tea bowl before drinking?',
    'Where do you offer the coin?',
    '这个南瓜是用什么做的？',
    '이 호박은 무엇으로 만들었나요?',
    '이 곰은 너무 작지 않나요?',
    '',
  ];
  good.forEach((s) => assert.equal(engine.isVisitorDirected(s), false, s));
});

test('safeObjectChips and guardQuestion give object questions in four languages', () => {
  const named = engine.safeObjectChips('手編みのかぼちゃ');
  assert.equal(named.length, 3);
  named.forEach((c) => {
    ['q', 'q_ja', 'q_zh', 'q_ko'].forEach((k) => {
      assert.ok(c[k].includes('手編みのかぼちゃ'), k);
      assert.equal(engine.isVisitorDirected(c[k]), false, c[k]);
    });
  });
  assert.equal(named[0].q_ja, '「手編みのかぼちゃ」は何ですか？');
  assert.equal(engine.safeObjectChips('호박')[0].q_ko, '‘호박’은 무엇인가요?');
  assert.equal(engine.safeObjectChips('나무 곰')[0].q_ko, '‘나무 곰’은 무엇인가요?');
  assert.equal(engine.safeObjectChips('찻잔')[0].q_ko, '‘찻잔’은 무엇인가요?');
  assert.equal(engine.safeObjectChips('화과자')[0].q_ko, '‘화과자’는 무엇인가요?');
  const bare = engine.safeObjectChips('');
  assert.deepEqual(bare.map((c) => c.q_ja), ['これは何ですか？', 'これは、どのように作られ、使われますか？', 'これは、なぜこの形（見た目）なのですか？']);
  assert.ok(bare.every((c) => /this/.test(c.q) && /这个/.test(c.q_zh) && /이것/.test(c.q_ko)));

  const bad = 'あなたの地域のカフェでは、どのような季節の移り変わりが見られますか？';
  assert.equal(engine.guardQuestion(bad, 'かぼちゃ', 'ja'), '「かぼちゃ」は何ですか？');
  assert.equal(engine.guardQuestion('In your region, how do cafes show the seasons?', 'pumpkin', 'en'), 'What is “pumpkin”?');
  assert.equal(engine.guardQuestion('你们那里的咖啡馆…', '', 'zh'), '这个是什么？');
  assert.equal(engine.guardQuestion('당신의 지역 카페에서는…', '', 'ko'), '이것은 무엇인가요?');
  assert.equal(engine.guardQuestion('この手編みのかぼちゃは、何でできていますか？', 'かぼちゃ', 'ja'), 'この手編みのかぼちゃは、何でできていますか？');
});

test('normalizeAskResult drops visitor-directed chips and fills with object chips', () => {
  const raw = {
    answer: 'a',
    answer_ja: 'あ',
    next_questions: [
      { q: 'What is the pumpkin made of?', q_ja: 'かぼちゃは何でできていますか？' },
      { q: 'In your region, how do cafes show the seasons?', q_ja: 'あなたの地域のカフェでは、季節をどう見せますか？' },
      { q: 'How does this differ in the West?', q_ja: '西洋ではどう違いますか？' },
      { q: 'Why is it orange?', q_ja: 'なぜオレンジ色なのですか？' },
    ],
  };
  const out = engine.normalizeAskResult(raw, { objectName: 'かぼちゃ' });
  assert.equal(out.chips.length, 3);
  assert.equal(out.chips[0].q, 'What is the pumpkin made of?');
  assert.equal(out.chips[1].q, 'Why is it orange?');
  assert.equal(out.chips[2].q_ja, '「かぼちゃ」は何ですか？');
  out.chips.forEach((c) => {
    ['q_ja', 'q_zh', 'q_ko'].forEach((k) => assert.ok(c[k], k));
    assert.equal(engine.isVisitorDirected(c.q) || engine.isVisitorDirected(c.q_ja), false);
  });
  const keys = out.chips.map((c) => c.q);
  assert.equal(new Set(keys).size, keys.length);

  const allBad = engine.normalizeAskResult({ next_questions: [
    { q: 'Is there something like this where you live?', q_ja: 'お住まいの地域にもありますか？' },
    { q: 'x', q_ja: 'y', q_zh: '你们那里有吗？' },
    { q: 'Do Asian cafes do this?', q_ja: 'z' },
    { q: 'abroad?', q_ja: 'w' },
  ] }, { objectName: 'かぼちゃ' });
  assert.deepEqual(allBad.chips.map((c) => c.q_ja), ['「かぼちゃ」は何ですか？', '「かぼちゃ」は、どのように作られ、使われますか？', '「かぼちゃ」は、なぜこの形（見た目）なのですか？']);

  const dup = engine.normalizeAskResult({ next_questions: [
    { q: 'What is “かぼちゃ”?', q_ja: '「かぼちゃ」は何ですか？' },
    { q: 'In your country?', q_ja: 'あなたの国では？' },
  ] }, { objectName: 'かぼちゃ' });
  assert.deepEqual(dup.chips.map((c) => c.q_ja), ['「かぼちゃ」は何ですか？', '「かぼちゃ」は、どのように作られ、使われますか？']);

  const good = engine.normalizeAskResult({ next_questions: [{ q: 'A?', q_ja: 'あ？' }, { q: 'B?', q_ja: 'い？' }] }, { objectName: 'かぼちゃ' });
  assert.deepEqual(good.chips.map((c) => c.q), ['A?', 'B?']);
});

test('no demo or sample question is visitor-directed', async () => {
  const { pickDemoSample, MOCK_RESULT } = await translate();
  const words = ['熊', '茶道', '寿司', '神社', '和菓子', '居酒屋'];
  const ids = words.map((w) => pickDemoSample(w).id);
  assert.deepEqual(ids, ['bear', 'tea', 'sushi', 'shrine', 'wagashi', 'izakaya']);
  words.forEach((w) => {
    const sample = pickDemoSample(w);
    const r = sample.result;
    ['curiosity_hook', 'curiosity_hook_ja', 'curiosity_hook_zh', 'curiosity_hook_ko'].forEach((k) => {
      if (!r[k]) return;
      assert.equal(engine.isVisitorDirected(r[k]), false, sample.id + ' ' + k);
      assert.doesNotMatch(r[k], /あなた|\byour\b|你|당신/, sample.id + ' ' + k);
    });
    const hooks = engine.sampleHooks(sample.id);
    assert.equal(r.curiosity_hook_ja, hooks.ja, sample.id + ' ja hook matches ask engine');
    assert.equal(r.curiosity_hook, hooks.en, sample.id + ' en hook matches ask engine');
  });
  assert.equal(pickDemoSample('熊').result, MOCK_RESULT);
  const langs = ['ja', 'en', 'zh', 'ko'];
  engine.SAMPLE_IDS.concat(['tendon']).forEach((id) => {
    const hooks = engine.sampleHooks(id);
    langs.forEach((lang) => {
      assert.equal(engine.isVisitorDirected(hooks[lang]), false, id + ' hook ' + lang);
      assert.doesNotMatch(hooks[lang], /あなた|\byour\b|你|당신/, id + ' hook ' + lang);
      const first = engine.demoAnswer(hooks[lang], 1, id);
      const answer = { ja: first.answer_ja, en: first.answer, zh: first.answer_zh, ko: first.answer_ko }[lang];
      assert.doesNotMatch(answer, /あなた|\byour\b|你|당신/, id + ' answer ' + lang);
      assert.doesNotMatch(answer, /[？?]$/, id + ' answer ends without a question ' + lang);
    });
    const seen = new Set();
    const queue = [hooks.ja];
    while (queue.length) {
      const q = queue.shift();
      if (seen.has(q)) continue;
      seen.add(q);
      const row = engine.demoAnswer(q, 1, id);
      row.next_questions.forEach((c) => {
        ['q', 'q_ja', 'q_zh', 'q_ko'].forEach((k) => assert.equal(engine.isVisitorDirected(c[k]), false, id + ' ' + c[k]));
        queue.push(c.q_ja);
      });
    }
  });
});

test('main.js guards the displayed curiosity hook', () => {
  const src = fs.readFileSync(path.join(root, 'main.js'), 'utf8');
  assert.match(src, /\$\('hook-text'\)\.textContent = guardedHook\(r\)/);
  assert.match(src, /isVisitorDirected\(hook\)/);
  assert.match(src, /safeObjectChips\(name\)\[0\]/);
  const sheet = fs.readFileSync(path.join(root, 'ask-sheet.js'), 'utf8');
  assert.match(sheet, /objectName: state\.objectName \|\| ''/);
});
