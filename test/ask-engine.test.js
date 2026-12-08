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
  assert.equal(config.current().reportAnswers, false);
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

test('every demo sample hook stays on that subject in ja and en', () => {
  const mark = {
    bear: { ja: /熊/, en: /bear/i },
    tea: { ja: /茶/, en: /tea|matcha/i },
    sushi: { ja: /寿司/, en: /sushi/i },
    shrine: { ja: /神社|鳥居/, en: /shrine|torii/i },
    wagashi: { ja: /菓子/, en: /wagashi|sweet/i },
    izakaya: { ja: /居酒屋/, en: /izakaya/i },
  };
  for (const id of engine.SAMPLE_IDS) {
    const hooks = engine.sampleHooks(id);
    for (const lang of ['ja', 'en']) {
      const byHook = engine.demoAnswer(hooks[lang], 1);
      const byId = engine.demoAnswer(hooks[lang], 1, id);
      const text = (row) => (lang === 'ja' ? row.answer_ja : row.answer);
      const chip = (row) => (lang === 'ja' ? row.next_questions[0].q_ja : row.next_questions[0].q);
      assert.match(text(byHook), mark[id][lang], id + ' ' + lang + ' hook');
      assert.match(text(byId), mark[id][lang], id + ' ' + lang + ' id');
      assert.match(chip(byHook), mark[id][lang], id + ' ' + lang + ' chip');
      assert.equal(byHook.source, 'demo');
    }
  }
  const bearJa = engine.demoAnswer(engine.sampleHooks('bear').ja, 1);
  assert.equal(engine.subjectFor(engine.sampleHooks('bear').ja), 'bear');
  assert.doesNotMatch(bearJa.answer_ja, /天丼|天ぷら/);
  assert.doesNotMatch(bearJa.next_questions[0].q_ja, /天丼|天ぷら/);
});

test('every chip path to depth 3 has its own answer in each language', () => {
  const langs = ['ja', 'en', 'zh', 'ko'];
  const answerKey = { ja: 'answer_ja', en: 'answer', zh: 'answer_zh', ko: 'answer_ko' };
  const questionKey = { ja: 'q_ja', en: 'q', zh: 'q_zh', ko: 'q_ko' };
  const ids = engine.SAMPLE_IDS.concat(['tendon']);
  ids.forEach((id) => {
    langs.forEach((lang) => {
      const seen = [];
      function step(question, depth) {
        const row = engine.demoAnswer(question, depth, id);
        const text = row[answerKey[lang]];
        assert.equal(typeof text, 'string');
        assert.ok(text.length > 0, id + ' ' + lang + ' depth ' + depth);
        assert.equal(seen.indexOf(text), -1, id + ' ' + lang + ' reused ' + text);
        seen.push(text);
        if (lang === 'ja') assert.equal(text.indexOf('デモでは、用意した質問にだけ'), -1);
        if (depth >= 3) {
          assert.equal(row.next_questions.length >= 0, true);
          return;
        }
        assert.equal(row.next_questions.length, 2, id + ' ' + lang + ' depth ' + depth);
        const chips = row.next_questions.map((chip) => chip[questionKey[lang]]);
        assert.notEqual(chips[0], chips[1]);
        chips.forEach((next) => step(next, depth + 1));
      }
      step(engine.sampleHooks(id)[lang], 1);
      assert.equal(seen.length, 7, id + ' ' + lang);
    });
  });
  const miss = engine.demoAnswer('これは用意していない自由入力です', 2, 'bear');
  assert.equal(miss.answer_ja, 'デモでは、用意した質問にだけ答えられます。');
  assert.equal(miss.answer, 'In the demo, only the prepared questions can be answered.');
  assert.equal(miss.answer_zh, '演示里只能回答准备好的问题。');
  assert.equal(miss.answer_ko, '데모에서는 준비한 질문에만 답할 수 있습니다.');
  assert.equal(miss.next_questions.length, 0);
  const bear = engine.demoAnswer(engine.sampleHooks('bear').ja, 1, 'bear');
  assert.equal(bear.answer_ja.indexOf('アイヌ'), -1);
  assert.equal(bear.answer.indexOf('Ainu'), -1);
  assert.match(engine.buildAskParts({ question: 'これは何？', lang: 'ja', depth: 1 }).parts[0].text, /質問で終えない/);
  assert.match(engine.buildAskParts({ question: 'これは何？', lang: 'en', depth: 1 }).parts[0].text, /店主や店の意図/);
  const prompt = engine.buildAskParts({ question: 'これは何？', lang: 'ja', depth: 1 }).parts[0].text;
  assert.match(prompt, /最初の文で/);
  assert.match(prompt, /書き写さない/);
  assert.match(prompt, /国や地域を主語にしない。誤解されやすい点を、日本の側から説明する。/);
  assert.doesNotMatch(prompt, /東西/);
  assert.match(prompt, /あなたの地域では/);
  assert.match(prompt, /in your region/);
  assert.match(prompt, /在你的国家/);
  assert.match(prompt, /당신의 지역에서는/);
  assert.match(prompt, /日本語・英語・中国語・韓国語/);
});

test('every ask entry keeps the object name and not the question', () => {
  const ask = require('../ask-sheet.js');
  const question = 'あなたの地域のカフェでは、どのような季節の移り変わりがインテリアのインスピレーションになっていますか？';
  // タグ起点の入口は廃止。タグカードを選んで「この問いを深掘りする」を押すと、選んだタグ名が tagTitle で渡る
  const tag = ask.resolveAskTarget({ origin: 'hook', question: question, tagTitle: 'クロッシェのかぼちゃ', sceneLabel: 'いまのカメラ映像' });
  assert.equal(tag.objectName, 'クロッシェのかぼちゃ');
  assert.notEqual(tag.objectName, question);
  const scene = ask.resolveAskTarget({ origin: 'scene', pickedTitle: '紅葉の枝', sceneLabel: 'いまのカメラ映像' });
  assert.equal(scene.objectName, '紅葉の枝');
  const hook = ask.resolveAskTarget({ origin: 'hook', question: question, pickedTitle: 'クロッシェのかぼちゃ', tagTitle: 'クロッシェのかぼちゃ', sceneLabel: 'いまのカメラ映像' });
  assert.equal(hook.objectName, 'クロッシェのかぼちゃ');
  assert.notEqual(hook.objectName, question);
  const hookBare = ask.resolveAskTarget({ origin: 'hook', question: question, sceneLabel: 'いまのカメラ映像' });
  assert.equal(hookBare.objectName, 'いまのカメラ映像');
  const chip = ask.resolveAskTarget({ origin: 'chip', question: question, objectName: 'クロッシェのかぼちゃ', sceneLabel: 'いまのカメラ映像' });
  assert.equal(chip.objectName, 'クロッシェのかぼちゃ');
  const typed = ask.resolveAskTarget({ origin: 'text', question: '自由入力の長い質問文です', objectName: '紅葉の枝', sceneLabel: 'いまのカメラ映像' });
  assert.equal(typed.objectName, '紅葉の枝');
  const retake = ask.resolveAskTarget({ origin: 'retake', question: question, objectName: 'クロッシェのかぼちゃ', sceneLabel: 'いまのカメラ映像' });
  assert.equal(retake.objectName, 'クロッシェのかぼちゃ');
});

test('a label that crosses the ask button shifts clear of it', () => {
  const shift = engine.shiftLabelOffButton(
    { cx: 1.2, cy: -0.4, hw: 0.6, hh: 0.15 },
    { minX: 1.4, maxX: 2.1, minY: -0.7, maxY: -0.2 }
  );
  assert.ok(shift.dx < 0);
  const clear = engine.shiftLabelOffButton(
    { cx: -1, cy: 0.8, hw: 0.2, hh: 0.1 },
    { minX: 1.4, maxX: 2.1, minY: -0.7, maxY: -0.2 }
  );
  assert.equal(clear.dx, 0);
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
  assert.equal(copy.limitMessage('SHOP_DAILY_CAP', 'zh').text, '今天本店的 AI 提问服务较为繁忙，暂时无法使用。翻译内容仍会显示。');
  assert.equal(copy.limitMessage('SHOP_DAILY_CAP', 'ko').text, '오늘은 이 가게의 AI 질문 서비스가 혼잡하여 이용할 수 없습니다. 번역은 그대로 표시됩니다.');
  assert.equal(copy.limitMessage('GLOBAL_DAILY_CAP', 'ja').text.includes('このお店だけの混雑ではありません'), true);
  assert.notEqual(copy.limitMessage('GLOBAL_DAILY_CAP', 'ja').text, copy.limitMessage('SHOP_DAILY_CAP', 'ja').text);
  assert.equal(copy.limitMessage('GLOBAL_DAILY_CAP', 'en').text.includes('not just this venue'), true);
  assert.equal(copy.limitMessage('GLOBAL_DAILY_CAP', 'zh').text.includes('不是本店'), true);
  assert.equal(copy.limitMessage('GLOBAL_DAILY_CAP', 'ko').text.includes('가게만의 혼잡이 아닙니다'), true);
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

/* 2026-12-08 JOE: 熊の最初の問いと続く問いは写真と字幕に写っているもの（木彫りの熊・観葉植物・障子）に合わせる。
   写真で見えないホクレンのマーク（前足の裏）の問いは外した。以前の由来の問い（いつ頃・どこで作られ始めたか、
   八雲の農家、土産として出回った理由）も写真から分からないので外したまま。 */
test('bear hook asks about the carved bear itself, and no bear question mentions Hokuren, Yakumo, origins, or souvenirs', async () => {
  const hooks = engine.sampleHooks('bear');
  assert.equal(hooks.ja, 'この木彫りの熊は、どんな姿を彫ったものですか？');
  assert.match(hooks.en, /carved bear/i);
  assert.match(hooks.zh, /木雕熊/);
  assert.match(hooks.ko, /나무 곰/);
  // フックへの答えは写真から見える熊の姿（4本足で立ち、口を開けている）
  const first = engine.demoAnswer(hooks.ja, 1, 'bear');
  assert.match(first.answer_ja, /四本の足で立ち、口を開けた熊/);
  assert.match(first.answer, /standing on all four legs with its mouth open/);
  assert.match(first.answer_zh, /四脚站立、张着嘴/);
  assert.match(first.answer_ko, /네 발로 서서 입을 벌린/);
  for (const lang of ['en', 'zh', 'ko']) assert.equal(engine.demoAnswer(hooks[lang], 1, 'bear').answer_ja, first.answer_ja, lang);
  // translate-engine の MOCK_RESULT の curiosity_hook と同じ問い
  const { MOCK_RESULT } = await import('../engine/translate-engine.js');
  assert.equal(MOCK_RESULT.curiosity_hook_ja, hooks.ja);
  assert.equal(MOCK_RESULT.curiosity_hook, hooks.en);
  assert.equal(MOCK_RESULT.curiosity_hook_zh, hooks.zh);
  assert.equal(MOCK_RESULT.curiosity_hook_ko, hooks.ko);
  const NG = /八雲|八云|야쿠모|Yakumo|由来|起源|유래|기원|origin|土産|souvenir|伴手礼|纪念品|기념품|1920|いつ頃|作られ始め|Hokuren|ホクレン|北联|호쿠렌|前足の裏|front paw|前爪底部|앞발 바닥/i;
  // フック・シーン入口・タグ入口から辿れる熊の問いと答えをすべて集める
  const start = [hooks.ja, ...engine.demoEntryChips('bear', 'scene').map((c) => c.q_ja)];
  for (let i = 0; i < 3; i++) {
    const entry = engine.demoTagEntry('bear', i);
    if (entry) start.push(entry.first.q_ja, ...entry.follow.map((c) => c.q_ja));
  }
  const seen = new Set();
  const queue = [...start];
  while (queue.length) {
    const q = queue.shift();
    if (seen.has(q)) continue;
    seen.add(q);
    const row = engine.demoAnswer(q, 1, 'bear');
    assert.notEqual(row.demo_miss, true, q);
    const texts = [q, row.answer, row.answer_ja, row.answer_zh, row.answer_ko];
    for (const c of row.next_questions) {
      texts.push(c.q, c.q_ja, c.q_zh, c.q_ko);
      queue.push(c.q_ja);
    }
    for (const t of [...texts, hooks.en, hooks.zh, hooks.ko]) assert.doesNotMatch(String(t), NG, q + ' -> ' + t);
  }
  assert.ok(seen.size >= 7, 'seen=' + seen.size);
});
