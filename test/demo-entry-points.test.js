import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { test } from 'node:test';

const require = createRequire(import.meta.url);
const engine = require('../engine/ask-engine.js');
require('../ask-copy.js');
const sheet = require('../ask-sheet.js');
const { pickDemoSample } = await import('../engine/translate-engine.js');

const LANGS = ['ja', 'en', 'zh', 'ko'];
const ANSWER_KEY = { ja: 'answer_ja', en: 'answer', zh: 'answer_zh', ko: 'answer_ko' };
const QUESTION_KEY = { ja: 'q_ja', en: 'q', zh: 'q_zh', ko: 'q_ko' };
const MISS = [
  'デモでは、用意した質問にだけ答えられます。',
  'In the demo, only the prepared questions can be answered.',
  '演示里只能回答准备好的问题。',
  '데모에서는 준비한 질문에만 답할 수 있습니다.',
];
const KEYWORD = { bear: '熊', tea: '抹茶', sushi: '寿司', shrine: '鳥居', wagashi: '和菓子', izakaya: '居酒屋' };

const KANA = /[぀-ヿ]/;
const HAN = /[一-鿿]/;
const HANGUL = /[가-힣]/;

function sample(id) {
  const picked = pickDemoSample(KEYWORD[id]);
  assert.equal(picked.id, id);
  return picked.result;
}

function assertLang(text, lang, where) {
  if (lang === 'ja') assert.ok(KANA.test(text), where + ' ja needs kana: ' + text);
  if (lang === 'en') assert.ok(!KANA.test(text) && !HAN.test(text) && !HANGUL.test(text), where + ' en has CJK: ' + text);
  if (lang === 'zh') assert.ok(HAN.test(text) && !KANA.test(text) && !HANGUL.test(text), where + ' zh mixed: ' + text);
  if (lang === 'ko') assert.ok(HANGUL.test(text), where + ' ko needs hangul: ' + text);
}

function sentenceCount(text, lang) {
  const re = lang === 'en' ? /[.!?]/g : lang === 'ko' ? /\./g : /。/g;
  return (text.match(re) || []).length;
}

/* タグ（0 / 1）を選んで「この問いを深掘りする」を押したときの、用意した質問（最初の1つ＋同じタグの残り） */
function tagEntryChips(id, index) {
  const entry = engine.demoTagEntry(id, index);
  return entry ? [entry.first].concat(entry.follow) : [];
}

/* 入口: フック・シーン・用意質問のあるタグ（tag0, tag1。bear は tag2 まで） */
function entriesFor(id) {
  const out = ['hook', 'scene'];
  for (let i = 0; i < engine.demoTagCount(id); i++) out.push('tag' + i);
  return out;
}

function tagNo(entry) {
  const m = /^tag(\d+)$/.exec(entry);
  return m ? Number(m[1]) : -1;
}

function entryQuestions(id, entry) {
  if (entry === 'hook') {
    const h = engine.sampleHooks(id);
    return [{ q: h.en, q_ja: h.ja, q_zh: h.zh, q_ko: h.ko }];
  }
  if (entry === 'scene') return engine.demoEntryChips(id, 'scene');
  // タグを選んだフックの入口は、最初の質問を1つ送る（残りは最初の答えの候補に出す: firstChips）
  return [engine.demoTagEntry(id, tagNo(entry)).first];
}

/* 最初の答えに出る候補。タグを選んだ入口では、同じタグの残りの質問を前に置く（ask-sheet.js withFollow と同じ。表示は3つまで） */
function firstChips(id, entry, row) {
  const follow = tagNo(entry) >= 0 ? engine.demoTagEntry(id, tagNo(entry)).follow : [];
  const seen = new Set();
  return follow.concat(row.next_questions).filter((c) => !seen.has(c.q_ja) && seen.add(c.q_ja)).slice(0, 3);
}

/* 入口用の返答（replies 7〜14。bear は 7〜17）の質問文の集合 */
function entryReplyQuestions(id) {
  const set = new Set();
  const tagChips = [];
  for (let i = 0; i < engine.demoTagCount(id); i++) tagChips.push(...tagEntryChips(id, i));
  engine.demoEntryChips(id, 'scene').concat(tagChips)
    .forEach((chip) => LANGS.forEach((l) => set.add(chip[QUESTION_KEY[l]])));
  return set;
}

test('every demo entry: each shown question to depth 3 has its own prepared answer in each language', () => {
  let visited = 0;
  engine.SAMPLE_IDS.forEach((id) => {
    const entryQs = entryReplyQuestions(id);
    entriesFor(id).forEach((entry) => {
      LANGS.forEach((lang) => {
        const firsts = entryQuestions(id, entry);
        assert.ok(firsts.length >= 1, id + ' ' + entry + ' has first questions');
        const where0 = id + ' ' + entry + ' ' + lang;
        function step(question, depth, path) {
          const where = where0 + ' d' + depth + ' ' + question;
          assertLang(question, lang, where + ' (question)');
          assert.equal(engine.isVisitorDirected(question), false, where);
          const row = engine.demoAnswer(question, depth, id);
          assert.notEqual(row.demo_miss, true, where);
          const text = row[ANSWER_KEY[lang]];
          assert.equal(typeof text, 'string');
          assert.ok(text.length > 0, where);
          assert.equal(MISS.indexOf(text), -1, where);
          assert.equal(path.indexOf(text), -1, where + ' repeats an answer on the same path');
          assertLang(text, lang, where);
          assert.ok(!/[？?]$/.test(text.trim()), where + ' ends with a question');
          assert.ok(!/アイヌ|Ainu|阿伊努|아이누/.test(text), where);
          assert.equal(engine.isVisitorDirected(text), false, where);
          if (entryQs.has(question)) {
            const n = sentenceCount(text, lang);
            assert.ok(n >= 2 && n <= 4, where + ' has ' + n + ' sentences');
          }
          visited++;
          if (depth >= 3) return;
          const chips = (depth === 1 ? firstChips(id, entry, row) : row.next_questions).map((chip) => chip[QUESTION_KEY[lang]]);
          assert.ok(chips.length >= 1, where + ' has no next question');
          const siblingAnswers = chips.map((q) => engine.demoAnswer(q, depth + 1, id)[ANSWER_KEY[lang]]);
          assert.equal(new Set(siblingAnswers).size, siblingAnswers.length, where + ' siblings share an answer');
          chips.forEach((q) => step(q, depth + 1, path.concat([text])));
        }
        const firstQs = firsts.map((chip) => chip[QUESTION_KEY[lang]]);
        const firstAnswers = firstQs.map((q) => engine.demoAnswer(q, 1, id)[ANSWER_KEY[lang]]);
        assert.equal(new Set(firstAnswers).size, firstAnswers.length, where0 + ' first answers repeat');
        firstQs.forEach((q) => step(q, 1, []));
      });
    });
  });
  assert.ok(visited > 0);
});

/* 見本には実際の写真が無いので、入口用の返答は「写っている・置いてある」と見えている体で書かない */
const SEEN = {
  ja: /写っています|並んでいます|載っています|置いてあります|敷いて|敷かれ/,
  en: /\b(pictured|is shown|are shown|is visible|are visible|sits on|rests on|are lined up|laid)\b/i,
  zh: /拍到|摆着|放着|铺着|画面中/,
  ko: /찍혀|놓여 있|깔려|보입니다/,
};

test('entry replies do not describe what the sample picture shows', () => {
  let checked = 0;
  engine.SAMPLE_IDS.forEach((id) => {
    entryReplyQuestions(id).forEach((q) => {
      const row = engine.demoAnswer(q, 1, id);
      LANGS.forEach((lang) => {
        const text = row[ANSWER_KEY[lang]];
        assert.ok(!SEEN[lang].test(text), id + ' ' + lang + ' ' + q + ': ' + text);
        checked++;
      });
    });
  });
  assert.ok(checked > 0);
});

test('entry rows always lead to depth 2 rows (replies 1 or 2)', () => {
  engine.SAMPLE_IDS.forEach((id) => {
    const depth2 = [1, 2].map((i) => engine.demoAnswer(engine.sampleHooks(id).ja, 1, id).next_questions[i - 1].q_ja);
    entryReplyQuestions(id).forEach((q) => {
      const row = engine.demoAnswer(q, 1, id);
      assert.ok(row.next_questions.length >= 1, id + ' ' + q);
      row.next_questions.forEach((chip) => assert.ok(depth2.includes(chip.q_ja), id + ' ' + q + ' → ' + chip.q_ja));
    });
  });
});

/* 見本のタグと、タグを選んだときの入口の質問（ask-engine の ENTRY_TAG）が合っていること */
function assertTagEntriesMatch(id) {
  const result = sample(id);
  assert.equal(engine.demoTagCount(id), result.tags.length, id);
  result.tags.forEach((tag, index) => {
    const chips = tagEntryChips(id, index);
    assert.equal(chips.length, 3, id + ' tag ' + index);
    const enName = tag.title.replace(/^the /i, '').toLowerCase();
    assert.ok(chips[0].q_ja.includes(tag.title_ja), id + ' ' + chips[0].q_ja);
    assert.ok(chips[0].q.toLowerCase().includes(enName), id + ' ' + chips[0].q);
    if (tag.title_zh) chips.forEach((chip) => assert.ok(chip.q_zh.includes(tag.title_zh), chip.q_zh));
    if (tag.title_ko) chips.forEach((chip) => assert.ok(chip.q_ko.includes(tag.title_ko), chip.q_ko));
  });
}

/* bear の見本のタグは写真に合わせて「木彫りの熊・ホクレンのマーク・障子」の3つ。
   ask-engine の bear の入口の質問も3つのタグに合わせた（タグ2＝障子は replies 15〜17）。 */
test('bear: entry questions match the new photo tags', () => {
  assertTagEntriesMatch('bear');
});

/* 3つのタグすべてに用意質問がある。用意質問の無いタグ番号（タグの数を超えた番号）を渡しても壊れず、フックの問いに戻る */
test('bear: a tag without prepared entry questions falls back to the hook (no crash)', () => {
  const result = sample('bear');
  assert.equal(result.tags.length, 3);
  assert.equal(engine.demoTagCount('bear'), 3);
  assert.ok(engine.demoTagEntry('bear', 2), 'tag 2 (障子) has prepared entry questions');
  assert.equal(engine.demoTagEntry('bear', 3), null);
  for (const lang of LANGS) {
    const sfx = lang === 'en' ? '' : '_' + lang;
    const got = sheet.hookEntryFor({ demo: true, hookQuestion: result['curiosity_hook' + sfx], demoSubject: 'bear', tagIndex: 3, tagTitle: result.tags[2]['title' + sfx] }, lang);
    assert.equal(got.question, result['curiosity_hook' + sfx], lang);
    assert.deepEqual(got.follow, [], lang);
  }
});

test('entry questions match each sample’s tags and are not shared between samples', () => {
  const owner = new Map();
  engine.SAMPLE_IDS.forEach((id) => {
    const result = sample(id);
    assertTagEntriesMatch(id);
    assert.equal(engine.demoEntryChips(id, 'scene').length, 2, id);
    assert.equal(engine.demoTagEntry(id, Math.max(result.tags.length, engine.demoTagCount(id))), null);
    // タグ起点の入口（「このタグについて聞く」）は廃止。demoEntryChips はシーンの入口だけ
    assert.deepEqual(engine.demoEntryChips(id, 'tag', 0), []);
    entryReplyQuestions(id).forEach((q) => {
      assert.ok(!owner.has(q) || owner.get(q) === id, q + ' is shared by ' + owner.get(q) + ' and ' + id);
      owner.set(q, id);
      assert.equal(engine.subjectFor(q, ''), id, q);
    });
  });
  assert.deepEqual(engine.demoEntryChips('tendon', 'scene'), []);
  assert.equal(engine.demoTagEntry('tendon', 0), null); // 施設が無いパックの見本は、タグの行を持たない
  assert.deepEqual(engine.demoEntryChips('nope', 'scene'), []);
  assert.equal(engine.demoTagEntry('bear', -1), null);
  assert.equal(engine.demoTagEntry('bear'), null);
  assert.deepEqual(engine.demoEntryChips('bear', 'hook', 0), []);
  assert.equal(engine.demoTagCount('tendon'), 0);
});

test('each sample’s hook is its first prepared question', () => {
  engine.SAMPLE_IDS.forEach((id) => {
    const result = sample(id);
    const hooks = engine.sampleHooks(id);
    assert.equal(hooks.ja, result.curiosity_hook_ja, id);
    assert.equal(hooks.en, result.curiosity_hook, id);
    if (result.curiosity_hook_zh) assert.equal(hooks.zh, result.curiosity_hook_zh, id);
    if (result.curiosity_hook_ko) assert.equal(hooks.ko, result.curiosity_hook_ko, id);
    [result.curiosity_hook_ja, result.curiosity_hook].forEach((q) => assert.equal(engine.subjectFor(q, id), id));
  });
});

test('the fixed demo reply comes only for free text that matches no prepared question', () => {
  engine.SAMPLE_IDS.forEach((id) => {
    const miss = engine.demoAnswer('これは用意していない自由入力です', 2, id);
    assert.equal(miss.demo_miss, true);
    assert.equal(miss.answer_ja, MISS[0]);
  });
  engine.SAMPLE_IDS.concat(['tendon']).forEach((id) => {
    const hook = engine.demoAnswer(engine.sampleHooks(id).ja, 1, id);
    const all = new Set([engine.sampleHooks(id).ja]);
    hook.next_questions.forEach((chip) => {
      all.add(chip.q_ja);
      engine.demoAnswer(chip.q_ja, 2, id).next_questions.forEach((c) => all.add(c.q_ja));
    });
    if (id !== 'tendon') entryReplyQuestions(id).forEach((q) => all.add(q));
    all.forEach((q) => {
      const row = engine.demoAnswer(q, 1, id);
      assert.notEqual(row.demo_miss, true, id + ' ' + q);
      LANGS.forEach((lang) => {
        assert.equal(engine.isVisitorDirected(row[ANSWER_KEY[lang]]), false, id + ' ' + q);
      });
      row.next_questions.forEach((chip) => LANGS.forEach((lang) => {
        assert.equal(engine.isVisitorDirected(chip[QUESTION_KEY[lang]]), false, chip[QUESTION_KEY[lang]]);
      }));
    });
  });
});

test('ask sheet seeds: demo entries use the prepared questions, normal tags ask about the object', () => {
  /* 「このタグについて聞く」は廃止し、タグを選んで「この問いを深掘りする」を押す入口（hookEntryFor）に置き換えた。
     デモの見本では、選んだタグの用意した質問を最初に送り、同じタグの残りを最初の答えの候補にする。 */
  LANGS.forEach((lang) => {
    const pick = (chip) => chip[QUESTION_KEY[lang]];
    engine.SAMPLE_IDS.forEach((id) => {
      const hook = engine.sampleHooks(id)[lang];
      [0, 1].forEach((index) => {
        const got = sheet.hookEntryFor({ demo: true, hookQuestion: hook, demoSubject: id, tagIndex: index, tagTitle: 'x' }, lang);
        assert.deepEqual([got.question].concat(got.follow.map(pick)), tagEntryChips(id, index).map(pick));
        // 見本 id があるデモは、registered が立っていても用意した質問のまま
        assert.deepEqual(sheet.hookEntryFor({ demo: true, registered: true, hookQuestion: hook, demoSubject: id, tagIndex: index, tagTitle: 'x' }, lang), got);
      });
      // タグを選ばずに押したときは、フックの問いそのもの
      assert.deepEqual(sheet.hookEntryFor({ demo: true, hookQuestion: hook, demoSubject: id, tagIndex: -1 }, lang), { question: hook, follow: [] });
      const scene = sheet.seedChipsFor({ demo: true, origin: 'scene', demoSubject: id }, lang);
      assert.deepEqual(scene.map((s) => s.question), engine.demoEntryChips(id, 'scene').map(pick));
    });
    /* 登録スポット（TENDN5 など。見本 id なし）のデモ: シーンの入口では定型文しか返らない質問を出さない（0件）。
       代わりに空状態で見本の料理へ案内する（demoSampleGuideFor）。 */
    assert.deepEqual(sheet.seedChipsFor({ demo: true, registered: true, origin: 'scene', demoSubject: '' }, lang), []);
    /* 見本 id も登録スポットも無い（結果なし・スポット未選択）デモでも、出さない */
    assert.deepEqual(sheet.seedChipsFor({ demo: true, origin: 'scene', demoSubject: '' }, lang), []);
    /* 'tendon' は hook 用の見本で SAMPLE_IDS に無い（シーンの入口の質問を持たない）ので、見本 id が特定できないのと同じ扱い。 */
    assert.deepEqual(sheet.seedChipsFor({ demo: true, origin: 'scene', demoSubject: 'tendon' }, lang), []);
    assert.deepEqual(sheet.seedChipsFor({ demo: true, registered: true, origin: 'scene', demoSubject: 'tendon' }, lang), []);
    /* 見本の分からない入口で、施設の行も無いときは、フックの問いのまま（定型文になる質問を作らない） */
    assert.deepEqual(sheet.hookEntryFor({ demo: true, registered: true, hookQuestion: '本文', demoSubject: '', tagIndex: 0, tagTitle: '天丼' }, lang), { question: '本文', follow: [] });
  });
  const body = 'カウンターに挿した赤い葉。季節の飾りとして置かれる。';
  const asked = (title, l) => {
    const got = sheet.hookEntryFor({ demo: false, hookQuestion: 'フックの問い', tagIndex: 0, tagTitle: title }, l);
    return [got.question].concat(got.follow.map((c) => c[QUESTION_KEY[l]]));
  };
  assert.ok(body.length > 0);
  const ja = asked('紅葉の枝', 'ja');
  assert.deepEqual(ja, [
    '「紅葉の枝」は、どういうものですか？',
    '「紅葉の枝」は、どうやって作られ、使われるのですか？',
    '「紅葉の枝」は、なぜこの形をしているのですか？',
  ]);
  const en = asked('Maple branch', 'en');
  assert.deepEqual(en, [
    'What is “Maple branch”?',
    'How is “Maple branch” made or used?',
    'Why does “Maple branch” look the way it does?',
  ]);
  assert.deepEqual(asked('Maple branch', 'zh'), [
    '“Maple branch”是什么？',
    '“Maple branch”是怎么做的，又是怎么用的？',
    '“Maple branch”为什么是这个样子？',
  ]);
  ja.concat(en).forEach((q) => {
    assert.ok(!q.includes('もう少し') && !q.includes('Tell me more') && !q.includes('赤い葉'), q);
    assert.equal(engine.isVisitorDirected(q), false);
  });
});

/* デモの登録スポット（見本 id なし）だけ、空状態に「見本の料理で試す」を出す。
   行き先は、入力欄に書いて翻訳するデモの既存の入口（pickDemoSample）で、SAMPLE_IDS の見本になる。 */
test('demo sample guide: only for a registered spot in the demo without a sample id, and it leads to an existing sample', () => {
  assert.equal(sheet.demoSampleGuideFor({ demo: true, registered: true, demoSubject: '' }), true);
  assert.equal(sheet.demoSampleGuideFor({ demo: true, registered: true, demoSubject: 'tendon' }), true);
  engine.SAMPLE_IDS.forEach((id) => {
    assert.equal(sheet.demoSampleGuideFor({ demo: true, registered: true, demoSubject: id }), false, id);
    assert.equal(sheet.demoSampleGuideFor({ demo: true, demoSubject: id }), false, id);
  });
  assert.equal(sheet.demoSampleGuideFor({ demo: true, registered: false, demoSubject: '' }), false);
  assert.equal(sheet.demoSampleGuideFor({ demo: false, registered: true, demoSubject: '' }), false);
  const dish = sheet.DEMO_SAMPLE_DISH;
  assert.ok(engine.SAMPLE_IDS.includes(dish.id), dish.id);
  assert.equal(pickDemoSample(dish.input).id, dish.id);
  assert.ok(engine.demoEntryChips(dish.id, 'scene').length > 0, 'the sample has prepared questions');
});

/* 入口用の返答は最初の1文で質問に答える。最初の文を「この例示では決めません」のような保留にしない */
const HEDGE = {
  ja: /決めません|扱いません|分かりません/,
  en: /\b(does not decide|doesn.t decide|does not settle|not decided|not covered|does not cover|leaves? .* open)\b/i,
  zh: /不作决定|不在此决定|不涉及|不决定/,
  ko: /정하지 않|다루지 않|정해 두지 않/,
};

function firstSentence(text, lang) {
  const re = lang === 'en' ? /^[^.!?]*[.!?]?/ : lang === 'ko' ? /^[^.]*\.?/ : /^[^。]*。?/;
  return text.match(re)[0];
}

test('entry replies answer the question in their first sentence, not with a hedge', () => {
  let checked = 0;
  engine.SAMPLE_IDS.forEach((id) => {
    entryReplyQuestions(id).forEach((q) => {
      const row = engine.demoAnswer(q, 1, id);
      LANGS.forEach((lang) => {
        const first = firstSentence(row[ANSWER_KEY[lang]], lang);
        assert.ok(first.length > 0, id + ' ' + lang + ' ' + q);
        assert.ok(!HEDGE[lang].test(first), id + ' ' + lang + ' ' + q + ': ' + first);
        checked++;
      });
    });
  });
  assert.ok(checked > 0);
});
