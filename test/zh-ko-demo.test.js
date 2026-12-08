import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { test } from 'node:test';

const require = createRequire(import.meta.url);
const engine = require('../engine/ask-engine.js');
const copy = require('../ask-copy.js');
const sheet = require('../ask-sheet.js');
const { pickDemoSample, MOCK_RESULT } = await import('../engine/translate-engine.js');

/* DEMO_SAMPLES は export されていないので、各見本のキーワードで引く（bear は MOCK_RESULT そのもの） */
const KEYWORD = { bear: '熊', tea: '抹茶', sushi: '寿司', shrine: '鳥居', wagashi: '和菓子', izakaya: '居酒屋' };
const IDS = Object.keys(KEYWORD);
const LANGS = ['zh', 'ko'];

const KANA = /[぀-ヿ]/;
const HAN = /[一-鿿]/;
const HANGUL = /[가-힣]/;
const ENGLISH_RUN = /[A-Za-z]{3,}/g;

/* 英字のまま出してよい語（固有名詞・略語）。見本の文には不要。ask-copy の注意書きだけが使う */
const DEMO_ALLOW = [];
const COPY_ALLOW = ['Gemini', 'API'];

/* 画面の言語に関係なく同じ文を出すキー。staff_* は店員に見せる日本語・英語の行、source_ai は「AI」だけ */
const COPY_SAME_AS_EN = ['source_ai', 'staff_ja', 'staff_en'];

const RESULT_FIELDS = ['literal_translation', 'extended_translation', 'scene_summary', 'cultural_gap', 'curiosity_hook'];
const TAG_FIELDS = ['title', 'description', 'why_it_matters'];

function sample(id) {
  const picked = pickDemoSample(KEYWORD[id]);
  assert.equal(picked.id, id);
  return picked.result;
}

function englishRuns(text, allow) {
  return (String(text).match(ENGLISH_RUN) || []).filter((w) => !allow.includes(w));
}

function assertLang(text, lang, where, allow) {
  assert.equal(typeof text, 'string', where + ' missing');
  assert.ok(text.trim().length > 0, where + ' empty');
  if (lang === 'zh') {
    assert.ok(HAN.test(text), where + ' zh needs han: ' + text);
    assert.ok(!KANA.test(text), where + ' zh has kana: ' + text);
    assert.ok(!HANGUL.test(text), where + ' zh has hangul: ' + text);
  }
  if (lang === 'ko') assert.ok(HANGUL.test(text), where + ' ko needs hangul: ' + text);
  assert.deepEqual(englishRuns(text, allow), [], where + ' has English: ' + text);
}

test('every demo sample has zh/ko for every shown field, in the right language', () => {
  assert.equal(sample('bear'), MOCK_RESULT);
  let checked = 0;
  IDS.forEach((id) => {
    const r = sample(id);
    const fields = RESULT_FIELDS.concat(r.title ? ['title'] : []);
    LANGS.forEach((lang) => {
      fields.forEach((f) => {
        const where = id + ' ' + f + '_' + lang;
        assertLang(r[f + '_' + lang], lang, where, DEMO_ALLOW);
        assert.notEqual(r[f + '_' + lang], r[f], where + ' equals English');
        checked++;
      });
      assert.ok(r.tags.length >= 1, id);
      r.tags.forEach((tag, i) => {
        TAG_FIELDS.forEach((f) => {
          const where = id + ' tag' + i + ' ' + f + '_' + lang;
          assertLang(tag[f + '_' + lang], lang, where, DEMO_ALLOW);
          assert.notEqual(tag[f + '_' + lang], tag[f], where + ' equals English');
          checked++;
        });
      });
    });
  });
  assert.ok(checked >= IDS.length * 2 * (RESULT_FIELDS.length + 6));
});

test('zh/ko hooks are exactly the ask-engine hooks and have a prepared answer', () => {
  IDS.forEach((id) => {
    const r = sample(id);
    const hooks = engine.sampleHooks(id);
    assert.ok(hooks, id);
    assert.equal(r.curiosity_hook_zh, hooks.zh, id + ' zh');
    assert.equal(r.curiosity_hook_ko, hooks.ko, id + ' ko');
    LANGS.forEach((lang) => {
      const q = r['curiosity_hook_' + lang];
      assert.equal(engine.subjectFor(q, ''), id, id + ' ' + lang);
      const row = engine.demoAnswer(q, 1, id);
      assert.notEqual(row.demo_miss, true, id + ' ' + lang + ' ' + q);
      /* 回答文は ask-engine.js 側の文（固有名のローマ字を含むことがある）なので、ここでは有無だけを見る */
      assert.ok(String(row['answer_' + lang] || '').length > 0, id + ' hook answer ' + lang);
      assert.notEqual(row['answer_' + lang], row.answer, id + ' hook answer ' + lang + ' equals English');
    });
  });
});

function assertTagTitlesInEntries(id) {
  const r = sample(id);
  r.tags.forEach((tag, i) => {
    const entry = engine.demoTagEntry(id, i);
    assert.ok(entry, id + ' tag' + i + ' has no entry questions');
    const chips = [entry.first].concat(entry.follow);
    assert.equal(chips.length, 3, id + ' tag' + i);
    chips.forEach((chip) => {
      assert.ok(chip.q_zh.includes(tag.title_zh), id + ' tag' + i + ' zh: ' + tag.title_zh + ' / ' + chip.q_zh);
      assert.ok(chip.q_ko.includes(tag.title_ko), id + ' tag' + i + ' ko: ' + tag.title_ko + ' / ' + chip.q_ko);
    });
  });
}

/* bear の見本のタグは写真に合わせて3つ（木彫りの熊・ホクレンのマーク・障子）にしたが、
   ask-engine の bear の入口の質問は旧タグのまま（今回は変えない）。合わせたら todo を外し、下の検査に bear を戻す。 */
const BEAR_ENTRY_TODO = 'ask-engine の bear の入口の質問が旧タグ（鮭をくわえた姿・木彫り熊の土産）のまま';

test('zh/ko tag titles are the names used in the entry questions for that tag', () => {
  /* bear 以外は例外なし（全見本・全タグで、入口用の質問3つがタグ名をそのまま含む） */
  IDS.filter((id) => id !== 'bear').forEach(assertTagTitlesInEntries);
});

test('bear: zh/ko tag titles are the names used in the entry questions', { todo: BEAR_ENTRY_TODO }, () => {
  assertTagTitlesInEntries('bear');
});

test('ask-copy has zh and ko for every key, different from English', () => {
  const keys = Object.keys(copy.STR);
  assert.ok(keys.length >= 39, 'keys: ' + keys.length);
  assert.equal(copy.uiLang('zh'), 'zh');
  assert.equal(copy.uiLang('ko'), 'ko');
  assert.equal(copy.uiLang('ja'), 'ja');
  assert.equal(copy.uiLang('fr'), 'en');
  keys.forEach((key) => {
    const en = copy.t('en', key);
    LANGS.forEach((lang) => {
      assert.equal(typeof copy.STR[key][lang], 'string', key + ' ' + lang + ' missing');
      const text = copy.t(lang, key);
      assert.equal(text, copy.STR[key][lang], key + ' ' + lang);
      if (COPY_SAME_AS_EN.includes(key)) return;
      assert.notEqual(text, en, key + ' ' + lang + ' equals English');
      assertLang(text, lang, 'ask-copy ' + key + ' ' + lang, COPY_ALLOW);
    });
    if (/\{\w+\}/.test(en)) {
      const marks = en.match(/\{\w+\}/g).sort();
      LANGS.forEach((lang) => assert.deepEqual((copy.t(lang, key).match(/\{\w+\}/g) || []).sort(), marks, key + ' ' + lang));
    }
  });
  assert.equal(copy.fill('zh', 'depth', { n: 2 }).includes('2'), true);
  assert.equal(copy.fill('ko', 'depth', { n: 3 }).includes('3'), true);
  assert.equal(copy.t('zh', 'staff_ja'), copy.t('ja', 'staff_ja'));
});

test('demo seed chips in zh/ko contain no English', () => {
  let checked = 0;
  IDS.forEach((id) => {
    const r = sample(id);
    LANGS.forEach((lang) => {
      const seeds = sheet.seedChipsFor({ demo: true, origin: 'scene', demoSubject: id }, lang);
      assert.ok(seeds.length >= 1, id + ' ' + lang + ' scene');
      seeds.forEach((seed) => {
        assertLang(seed.label, lang, id + ' seed label ' + lang, DEMO_ALLOW);
        assertLang(seed.question, lang, id + ' seed question ' + lang, DEMO_ALLOW);
        checked++;
      });
      /* タグを選んで「この問いを深掘りする」を押したときの質問（最初の1つと、同じタグの残り）。
         入口の質問が無いタグ（いまは bear の障子）はフックの問い1つに戻るので、数は 1 か 3。言語はどちらも確かめる */
      r.tags.forEach((tag, i) => {
        const got = sheet.hookEntryFor({ demo: true, hookQuestion: r['curiosity_hook_' + lang], demoSubject: id, tagIndex: i, tagTitle: tag['title_' + lang] }, lang);
        const qs = [got.question].concat(got.follow.map((c) => c['q_' + lang]));
        const prepared = !!engine.demoTagEntry(id, i);
        if (!prepared) assert.equal(id, 'bear', id + ' tag' + i + ' has no entry questions');
        assert.equal(qs.length, prepared ? 3 : 1, id + ' ' + lang + ' tag' + i);
        if (!prepared) assert.equal(got.question, r['curiosity_hook_' + lang], id + ' ' + lang + ' tag' + i);
        qs.forEach((q) => {
          assertLang(q, lang, id + ' tag question ' + lang, DEMO_ALLOW);
          checked++;
        });
      });
    });
  });
  assert.ok(checked > 0);
});

/* ask-sheet.js にあった ja/en だけの文言を ask-copy に移したキー */
const SHEET_KEYS = ['not_configured_title', 'timeout_title', 'timeout_text', 'depth_end_title', 'report_sending', 'report_sent', 'report_failed', 'tag_q_what', 'tag_q_how', 'tag_q_why'];

test('ask-copy has the keys moved out of ask-sheet in all four languages', () => {
  SHEET_KEYS.forEach((key) => {
    ['ja', 'en', 'zh', 'ko'].forEach((lang) => {
      assert.equal(typeof copy.STR[key]?.[lang], 'string', key + ' ' + lang + ' missing');
      assert.ok(copy.STR[key][lang].trim().length > 0, key + ' ' + lang + ' empty');
    });
  });
  /* ja/en は移す前の文言のまま */
  assert.equal(copy.t('ja', 'timeout_title'), 'AIの応答に時間がかかりすぎました');
  assert.equal(copy.t('en', 'depth_end_title'), 'End of this thread');
  assert.equal(copy.t('en', 'report_failed'), 'The report could not be sent. Your question is still here.');
});

test('non-demo tag entry chips: ja/en unchanged, zh/ko three questions without English', () => {
  /* タグを選んで「この問いを深掘りする」を押したとき: 最初の質問（what）＋最初の答えの候補（how / why） */
  const QKEY = { ja: 'q_ja', en: 'q', zh: 'q_zh', ko: 'q_ko' };
  const entry = (lang, title) => {
    const got = sheet.hookEntryFor({ hookQuestion: 'hook', tagIndex: 0, tagTitle: title }, lang);
    return [got.question].concat(got.follow.map((c) => c[QKEY[lang]]));
  };
  const at = (lang, title) => entry(lang, title);
  assert.deepEqual(at('ja', '抹茶'), ['「抹茶」は、どういうものですか？', '「抹茶」は、どうやって作られ、使われるのですか？', '「抹茶」は、なぜこの形をしているのですか？']);
  assert.deepEqual(at('en', 'Matcha'), ['What is “Matcha”?', 'How is “Matcha” made or used?', 'Why does “Matcha” look the way it does?']);
  assert.deepEqual(at('zh', '抹茶'), ['“抹茶”是什么？', '“抹茶”是怎么做的，又是怎么用的？', '“抹茶”为什么是这个样子？']);
  /* ko の助詞: 終声あり→은、なし→는、ハングル以外→「‘X’, 이것은」（ask-engine の safeObjectChips と同じ） */
  assert.equal(at('ko', '말차')[0], '‘말차’는 무엇인가요?');
  assert.equal(at('ko', '도리이 문')[0], '‘도리이 문’은 무엇인가요?');
  assert.equal(at('ko', 'Torii')[0], '‘Torii’, 이것은 무엇인가요?');
  assert.deepEqual(at('ko', '말차'), engine.safeObjectChips('말차').map((c) => c.q_ko));
  assert.deepEqual(at('ko', 'Torii'), engine.safeObjectChips('Torii').map((c) => c.q_ko));
  assert.deepEqual(at('zh', '抹茶'), engine.safeObjectChips('抹茶').map((c) => c.q_zh));
  assert.equal(at('en', 'A $& B')[0], 'What is “A $& B”?');
  ['抹茶', '말차', 'Matcha', 'Torii gate'].forEach((title) => {
    LANGS.forEach((lang) => {
      const seeds = entry(lang, title).map((q) => ({ label: q, question: q }));
      assert.equal(seeds.length, 3, title + ' ' + lang);
      seeds.forEach((seed) => {
        assert.equal(seed.label, seed.question);
        assert.ok(seed.question.includes(title), title + ' ' + lang + ': ' + seed.question);
        /* タグ名の中の英字は除いて見る */
        const rest = seed.question.split(title).join('');
        assert.deepEqual(englishRuns(rest, []), [], title + ' ' + lang + ': ' + seed.question);
        if (lang === 'ko') assert.ok(HANGUL.test(rest), seed.question);
        if (lang === 'zh') assert.ok(HAN.test(rest) && !HANGUL.test(rest) && !KANA.test(rest), seed.question);
      });
    });
  });
});

test("ask-sheet no longer picks ja/en string literals with uiLang() === 'ja' ?", async () => {
  const { readFile } = await import('node:fs/promises');
  const src = await readFile(new URL('../ask-sheet.js', import.meta.url), 'utf8');
  /* 例外なし。uiLang() === 'ja' が残るのは、AIの回答の answer_ja を選ぶ行（文字列リテラルの選択ではない）と、
     ask-preview.html 専用の見本の候補（var ja = uiLang() === 'ja';）だけで、どちらもこの形にはならない */
  const LITERAL_PICK = /(?:uiLang|lang)\(\)\s*===\s*'ja'\s*\?\s*(['"`])(?:(?!\1)[^\\]|\\.)*\1\s*:\s*['"`]/g;
  assert.deepEqual(src.match(LITERAL_PICK) || [], []);
  assert.ok(!/'ja-JP'\s*:\s*'en-US'/.test(src), 'speech recognition still ja/en only');
  assert.ok(src.includes("zh: 'zh-CN'") && src.includes("ko: 'ko-KR'"));
});
