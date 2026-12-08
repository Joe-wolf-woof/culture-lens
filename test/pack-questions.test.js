'use strict';

/* パック（店の登録内容）の curiosity_hook は、来訪者に問い返さず、見えている対象についての問いにする。
   デモでは、その hook に用意した回答があり、深さ3まで用意した回答が続く。 */

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const engine = require('../engine/ask-engine.js');

const ROOT = path.join(__dirname, '..');
const PACK_DIR = path.join(ROOT, 'packs');
const LANGS = ['ja', 'en', 'zh', 'ko'];
const ANSWER_KEY = { ja: 'answer_ja', en: 'answer', zh: 'answer_zh', ko: 'answer_ko' };
const QUESTION_KEY = { ja: 'q_ja', en: 'q', zh: 'q_zh', ko: 'q_ko' };
const ADDRESS = /あなた|お客様|\byou\b|\byour\b|你|您|당신/i;
const LUMP_WORDS = /アイヌ|Ainu|海外では|西洋/;
const MISS_JA = 'デモでは、用意した質問にだけ答えられます。';

const LANG_SHAPE = {
  ja: /[ぁ-んァ-ヶ]/,
  en: /^[\x20-\x7e’“”—–]+$/,
  zh: /[一-鿿]/,
  ko: /[가-힣]/,
};

function readJson(file) {
  return JSON.parse(fs.readFileSync(path.join(PACK_DIR, file), 'utf8'));
}

function packFiles() {
  return fs.readdirSync(PACK_DIR).filter((f) => f.endsWith('.json') && f !== 'manifest.json');
}

const NEW_HOOKS = {
  TENDN5: {
    ja: 'この天丼の上には、何がのっていますか？',
    en: 'What is on top of this tendon?',
    zh: '这碗天丼上面放着什么？',
    ko: '이 덴돈 위에는 무엇이 올라가 있나요?',
  },
  EBTST7: {
    ja: 'この定食には、何がついていますか？',
    en: 'What comes with this teishoku?',
    zh: '这份定食配有什么？',
    ko: '이 정식에는 무엇이 함께 나오나요?',
  },
  TENPRA: {
    ja: 'この天丼は、どういう料理ですか？',
    en: 'What kind of dish is this tendon?',
    zh: '这碗天丼是什么样的料理？',
    ko: '이 덴돈은 어떤 요리인가요?',
  },
};

function spotsByQr() {
  const out = {};
  packFiles().forEach((file) => {
    readJson(file).spots.forEach((spot) => { out[spot.qr_code] = spot; });
  });
  return out;
}

function assertAnswer(row, lang, label) {
  const text = row[ANSWER_KEY[lang]];
  assert.notEqual(row.demo_miss, true, label);
  assert.equal(typeof text, 'string', label);
  assert.ok(text.trim().length > 0, label + ' empty');
  assert.match(text, LANG_SHAPE[lang], label + ' language');
  assert.ok(text.indexOf(MISS_JA) === -1, label + ' fixed text');
  assert.doesNotMatch(text, /[?？]\s*$/, label + ' ends with a question');
  assert.doesNotMatch(text, LUMP_WORDS, label + ' lump');
  assert.equal(engine.isVisitorDirected(text), false, label + ' visitor-directed');
  return text;
}

/* hook から深さ3までチップを全部たどり、たどった回答の数を返す。 */
function walk(hook, lang, label) {
  const seen = [];
  function step(question, depth) {
    const row = engine.demoAnswer(question, depth);
    const text = assertAnswer(row, lang, label + ' ' + lang + ' d' + depth + ' ' + question);
    assert.equal(seen.indexOf(text), -1, label + ' ' + lang + ' reused ' + text);
    seen.push(text);
    if (depth >= 3) {
      assert.equal(row.next_questions.length, 0, label + ' depth 3 has no further chips');
      return;
    }
    assert.equal(row.next_questions.length, 2, label + ' ' + lang + ' d' + depth);
    row.next_questions.forEach((chip) => {
      const q = chip[QUESTION_KEY[lang]];
      assert.ok(q && q.trim(), label + ' chip empty');
      assert.equal(engine.isVisitorDirected(q), false, q);
      assert.doesNotMatch(q, LUMP_WORDS, q);
      step(q, depth + 1);
    });
  }
  step(hook, 1);
  return seen.length;
}

test('every pack hook asks about the object, not the visitor', () => {
  packFiles().forEach((file) => {
    readJson(file).spots.forEach((spot) => {
      Object.keys(spot.content || {}).forEach((lang) => {
        const hook = spot.content[lang].curiosity_hook || '';
        const label = file + ' ' + spot.qr_code + ' ' + lang;
        assert.equal(engine.isVisitorDirected(hook), false, label);
        assert.doesNotMatch(hook, ADDRESS, label);
      });
    });
  });
});

test('the rewritten pack hooks are the ones in the packs', () => {
  const spots = spotsByQr();
  Object.keys(NEW_HOOKS).forEach((qr) => {
    const content = spots[qr].content;
    Object.keys(content).forEach((lang) => {
      assert.equal(content[lang].curiosity_hook, NEW_HOOKS[qr][lang], qr + ' ' + lang);
    });
  });
});

test('each new pack hook reaches its prepared demo answer in all four languages', () => {
  const subject = { TENDN5: 'tendon', EBTST7: 'teishoku', TENPRA: 'tendon' };
  Object.keys(NEW_HOOKS).forEach((qr) => {
    LANGS.forEach((lang) => {
      const hook = NEW_HOOKS[qr][lang];
      assert.equal(engine.subjectFor(hook), subject[qr], qr + ' ' + lang);
      const row = engine.demoAnswer(hook, 1);
      LANGS.forEach((l) => assertAnswer(row, l, qr + ' asked in ' + lang + ' answered in ' + l));
      assert.equal(row.next_questions.length, 2, qr + ' ' + lang);
    });
  });
});

test('tendon pack hooks: every chip path to depth 3 has its own answer', () => {
  ['TENDN5', 'TENPRA'].forEach((qr) => {
    LANGS.forEach((lang) => {
      assert.equal(walk(NEW_HOOKS[qr][lang], lang, qr), 7, qr + ' ' + lang);
    });
  });
});

test('teishoku: all seven replies are reached once, in every language', () => {
  assert.deepEqual(engine.PACK_SUBJECT_IDS, ['tendon', 'teishoku']);
  assert.equal(engine.SAMPLE_IDS.indexOf('teishoku'), -1);
  assert.equal(engine.SAMPLE_IDS.indexOf('tendon'), -1);
  assert.deepEqual(engine.sampleHooks('teishoku'), {
    ja: NEW_HOOKS.EBTST7.ja, en: NEW_HOOKS.EBTST7.en, zh: NEW_HOOKS.EBTST7.zh, ko: NEW_HOOKS.EBTST7.ko,
  });
  assert.deepEqual(engine.demoEntryChips('teishoku', 'scene'), []);
  assert.equal(engine.demoTagCount('teishoku'), 0);
  LANGS.forEach((lang) => {
    assert.equal(walk(NEW_HOOKS.EBTST7[lang], lang, 'EBTST7'), 7, lang);
  });
});

test('the new demo answers make no regional or cultural comparisons', () => {
  const questions = new Set();
  Object.keys(NEW_HOOKS).forEach((qr) => {
    const first = engine.demoAnswer(NEW_HOOKS[qr].ja, 1);
    questions.add(NEW_HOOKS[qr].ja);
    first.next_questions.forEach((chip) => {
      questions.add(chip.q_ja);
      engine.demoAnswer(chip.q_ja, 2).next_questions.forEach((c) => questions.add(c.q_ja));
    });
  });
  questions.forEach((q) => {
    const row = engine.demoAnswer(q, 1);
    LANGS.forEach((lang) => assert.doesNotMatch(row[ANSWER_KEY[lang]], LUMP_WORDS, q + ' ' + lang));
  });
});

test('pack_version and updated_at in each pack match the manifest', () => {
  const manifest = readJson('manifest.json');
  manifest.facilities.forEach((entry) => {
    const pack = JSON.parse(fs.readFileSync(path.join(ROOT, entry.pack_url), 'utf8'));
    assert.equal(pack.facility_id, entry.facility_id);
    assert.equal(pack.pack_version, entry.pack_version, entry.facility_id);
    assert.equal(pack.updated_at, entry.updated_at, entry.facility_id);
  });
});

/* TENDN5（天ぷら まるや の天丼）の「タレはなぜ甘辛い」の回答が言う材料と継ぎ足しは、パックのタレのタグに書いてある。
   回答とパックがずれないように、4言語の回答の語と、その言語で表示するパック本文（zh/ko は既定言語へのフォールバック）を照らす。 */
test('TENDN5: the tare answer only names what the pack tare tag says (soy sauce, mirin, dashi, topped up)', () => {
  const pack = readJson('demo-tempura-01.json');
  const spot = pack.spots.find((s) => s.qr_code === 'TENDN5');
  const CONCEPTS = [
    { ja: /醤油/, en: /soy sauce/i, zh: /酱油/, ko: /간장/ },
    { ja: /みりん/, en: /\bmirin\b/i, zh: /味醂/, ko: /미림/ },
    { ja: /出汁/, en: /\bdashi\b/i, zh: /高汤/, ko: /다시/ },
    { ja: /継ぎ足/, en: /\btopp(ed|ing)[ -]up\b/i, zh: /添加/, ko: /덧부어/ },
  ];
  const row = engine.demoAnswer('天丼のタレは、なぜ甘辛いのですか？', 2, 'tendon', 'demo-tempura-01');
  assert.notEqual(row.demo_miss, true);
  LANGS.forEach((lang) => {
    const answer = row[ANSWER_KEY[lang]];
    const contentLang = spot.content[lang] ? lang : pack.facility.default_lang;
    const tare = spot.content[contentLang].tags[1];
    assert.ok(/タレ|sauce/i.test(tare.title), contentLang + ' ' + tare.title);
    const packText = tare.description + ' ' + tare.why_it_matters;
    CONCEPTS.forEach((c) => {
      assert.ok(c[lang].test(answer), lang + ' answer lacks ' + c[lang] + ': ' + answer);
      assert.ok(c[contentLang].test(packText), contentLang + ' pack lacks ' + c[contentLang] + ': ' + packText);
    });
  });
});

test('demo-tempura-01 is at pack_version 18 and no spot is shown as confirmed (the shop has not checked the new text)', () => {
  const pack = readJson('demo-tempura-01.json');
  assert.equal(pack.pack_version, 18);
  // manifest も同じ版を指す（版を上げ忘れると端末のキャッシュが古い本文のまま）
  const entry = readJson('manifest.json').facilities.find((f) => f.facility_id === 'demo-tempura-01');
  assert.equal(entry.pack_version, pack.pack_version);
  assert.equal(entry.updated_at, pack.updated_at);
  pack.spots.forEach((spot) => {
    const sv = spot.supervision || {};
    assert.notEqual(sv.supervised, true, spot.qr_code);
    assert.notEqual(sv.confirmed_pack_version, pack.pack_version, spot.qr_code);
  });
});

/* ---------- 回答とパック本文のずれ防止（海老の本数／タレをかけるタイミング／TENPRA のタレ／EBTST7 の味噌汁） ----------
   'tendon' の回答は TENDN5（demo-tempura-01）と TENPRA（sample-tempura-01）の両方の hook から辿れるので、
   施設ごとの回答（demoAnswer の第4引数 facilityId）で、それぞれのパックの本文に合わせる。
   各回答の要点語が、4言語の回答と、その言語のパック本文（無い言語は既定言語の en）の両方にあることを確かめる。 */
const TEXT_KEYS = ['title', 'literal_translation', 'extended_translation', 'scene_summary', 'cultural_gap', 'curiosity_hook'];
function spotText(spot, lang) {
  const c = spot.content[lang];
  return TEXT_KEYS.map((k) => c[k] || '').concat((c.tags || []).flatMap((t) => [t.title, t.description, t.why_it_matters])).join(' ');
}
function spotOf(file, qr) {
  const pack = readJson(file);
  return { pack, spot: pack.spots.find((s) => s.qr_code === qr) };
}
/* concepts: 回答とパックの両方にある語。forbid: パック本文に無ければ回答も言わない語（言語ごと） */
function checkAnswerAgainstPack({ file, qr, question, subject, facility, concepts, forbid }) {
  const { pack, spot } = spotOf(file, qr);
  const row = engine.demoAnswer(question, 2, subject, facility);
  LANGS.forEach((lang) => {
    const label = qr + ' ' + lang + ' ' + question;
    const answer = assertAnswer(row, lang, label);
    const contentLang = spot.content[lang] ? lang : pack.facility.default_lang;
    const packText = spotText(spot, contentLang);
    (concepts || []).forEach((c) => {
      assert.match(answer, c[lang], label + ' answer lacks ' + c[lang] + ': ' + answer);
      assert.match(packText, c[contentLang], label + ' pack lacks ' + c[contentLang]);
    });
    (forbid || []).forEach((c) => {
      if (c[contentLang].test(packText)) return;
      assert.doesNotMatch(answer, c[lang], label + ' says what the pack does not: ' + answer);
    });
  });
  return row;
}
const NOT_WRITTEN = { ja: /書かれていません|決めていません/, en: /not (say|written|decide)|does not (say|decide)/i, zh: /没有写|没有定/, ko: /적혀 있지 않|정하지 않/ };

test('TENDN5: the shrimp-count answer says two shrimp, as the pack does (not "not written")', () => {
  const row = checkAnswerAgainstPack({
    file: 'demo-tempura-01.json', qr: 'TENDN5', question: '海老は、何本のることが多いですか？', subject: 'tendon', facility: 'demo-tempura-01',
    concepts: [{ ja: /海老2本/, en: /\btwo shrimp\b/i, zh: /两只虾/, ko: /새우 두 마리/ }],
  });
  LANGS.forEach((lang) => assert.doesNotMatch(row[ANSWER_KEY[lang]], NOT_WRITTEN[lang], lang));
});

/* EBTST7 の写真には海老天が3本写っている（JOE 2026-12-08 19:15）。TENDN5（天丼）の2本とは別。 */
test('EBTST7: the pack text and the hook answer say three shrimp in every language (not two)', () => {
  const row = checkAnswerAgainstPack({
    file: 'demo-tempura-01.json', qr: 'EBTST7', question: 'この定食には、何がついていますか？', subject: 'teishoku', facility: 'demo-tempura-01',
    concepts: [{ ja: /海老3本/, en: /\bthree shrimp\b/i, zh: /三只虾/, ko: /새우 세 마리/ }],
  });
  const TWO = { ja: /2本|２本|二本/, en: /\btwo shrimp\b/i, zh: /两只虾|二只虾/, ko: /새우 두 마리/ };
  LANGS.forEach((lang) => assert.doesNotMatch(row[ANSWER_KEY[lang]], TWO[lang], lang));
  const { spot } = spotOf('demo-tempura-01.json', 'EBTST7');
  Object.keys(spot.content).forEach((lang) => {
    assert.doesNotMatch(spotText(spot, lang), TWO[lang], 'EBTST7 pack ' + lang);
    assert.match(spot.content[lang].extended_translation, { ja: /海老3本/, en: /^Three shrimp\b/ }[lang], 'EBTST7 pack ' + lang);
  });
  // TENDN5（天丼）は2本のまま
  const tendn5 = spotOf('demo-tempura-01.json', 'TENDN5').spot;
  assert.match(tendn5.content.ja.extended_translation, /海老2本/);
  assert.match(tendn5.content.en.extended_translation, /^Two shrimp\b/);
});

test('TENPRA: the shrimp-count answer stays "not written" and does not borrow TENDN5\'s two shrimp', () => {
  const { spot } = spotOf('sample-tempura-01.json', 'TENPRA');
  Object.keys(spot.content).forEach((lang) => assert.doesNotMatch(spotText(spot, lang), /[0-9０-９]本|\btwo\b|两只|두 마리/i, 'TENPRA pack has no shrimp count ' + lang));
  const row = engine.demoAnswer('海老は、何本のることが多いですか？', 2, 'tendon', 'sample-tempura-01');
  LANGS.forEach((lang) => {
    const answer = assertAnswer(row, lang, 'TENPRA shrimp ' + lang);
    assert.match(answer, NOT_WRITTEN[lang], lang + ' ' + answer);
    assert.doesNotMatch(answer, /2本|\btwo\b|两只|두 마리/i, lang + ' ' + answer);
  });
});

/* 質問の数え方（助数詞）と、TENDN5・TENPRA の両方の回答の数え方が揃っていること */
test('shrimp-count question uses the same counter as both TENDN5 and TENPRA answers', () => {
  const COUNTER = { ja: /本/, en: /\bshrimp\b/i, zh: /只/, ko: /마리/ };
  const Q = { ja: '海老は、何本のることが多いですか？', en: 'How many shrimp are often on it?', zh: '上面通常有几只虾？', ko: '새우는 몇 마리가 자주 올라가나요?' };
  ['demo-tempura-01', 'sample-tempura-01'].forEach((facility) => {
    LANGS.forEach((lang) => {
      const label = facility + ' ' + lang;
      const row = engine.demoAnswer(Q[lang], 2, 'tendon', facility);
      const answer = assertAnswer(row, lang, label);
      assert.match(Q[lang], COUNTER[lang], label + ' question: ' + Q[lang]);
      assert.match(answer, COUNTER[lang], label + ' answer: ' + answer);
      if (lang === 'ja') assert.doesNotMatch(Q.ja + answer, /尾/, label);
    });
  });
});

test('TENDN5: the "sauce before eating?" answer says the sauce is poured over, as the pack does (not "not decided")', () => {
  const row = checkAnswerAgainstPack({
    file: 'demo-tempura-01.json', qr: 'TENDN5', question: 'タレは、食べる前にかけるのですか？', subject: 'tendon', facility: 'demo-tempura-01',
    concepts: [{ ja: /回しかけ/, en: /poured over/i, zh: /浇了一圈/, ko: /둘러 끼얹/ }],
    // 「店ごとに違う」「別に添える」はパックに無い
    forbid: [{ ja: /店ごと|添え/, en: /differs by shop|on the side/i, zh: /每家店不同|另外附上/, ko: /가게마다|곁들여/ }],
  });
  LANGS.forEach((lang) => assert.doesNotMatch(row[ANSWER_KEY[lang]], NOT_WRITTEN[lang], lang));
});

test('TENPRA: the tare answer says tentsuyu-based, as the sample pack does, and does not name TENDN5\'s ingredients', () => {
  checkAnswerAgainstPack({
    file: 'sample-tempura-01.json', qr: 'TENPRA', question: '天丼のタレは、なぜ甘辛いのですか？', subject: 'tendon', facility: 'sample-tempura-01',
    concepts: [{ ja: /天つゆ/, en: /tentsuyu/i, zh: /天汁/, ko: /덴쓰유/ }, { ja: /甘辛/, en: /sweet-savory/i, zh: /甜咸/, ko: /달콤짭짤/ }],
    forbid: [
      { ja: /醤油/, en: /soy sauce/i, zh: /酱油/, ko: /간장/ },
      { ja: /みりん/, en: /\bmirin\b/i, zh: /味醂/, ko: /미림/ },
      { ja: /出汁/, en: /\bdashi\b/i, zh: /高汤/, ko: /다시/ },
      { ja: /継ぎ足/, en: /topp(ed|ing)[ -]up/i, zh: /添加/, ko: /덧부어/ },
    ],
  });
  // TENDN5 側のタレの回答は、TENDN5 のパックのまま（天つゆとは言わない）
  const tendn5 = engine.demoAnswer('天丼のタレは、なぜ甘辛いのですか？', 2, 'tendon', 'demo-tempura-01');
  assert.doesNotMatch(tendn5.answer_ja, /天つゆ/);
  assert.match(tendn5.answer_ja, /醤油/);
});

test('EBTST7: the miso-soup answers stay within the pack text (a sip of miso soup while moving around the tray)', () => {
  const concepts = [
    { ja: /味噌汁一口/, en: /sip of miso soup/i, zh: /一口味噌汤/, ko: /된장국 한 모금/ },
    { ja: /盆の上を回る/, en: /around the tray/i, zh: /托盘上轮流/, ko: /쟁반 위를 돌/ },
  ];
  const forbid = [
    { ja: /最後にまとめて/, en: /all at the end/i, zh: /留到最后/, ko: /마지막에 한꺼번에/ },
    { ja: /一皿ずつ/, en: /one dish at a time/i, zh: /一碟吃完/, ko: /한 접시씩/ },
  ];
  ['この定食は、どんな順番で食べるのですか？', '味噌汁は、いつ飲むのですか？'].forEach((question) => {
    const row = checkAnswerAgainstPack({ file: 'demo-tempura-01.json', qr: 'EBTST7', question, subject: 'teishoku', facility: 'demo-tempura-01', concepts, forbid });
    // ja のパックに無い言い方は、4言語とも言わない（言語で内容を揃える）
    LANGS.forEach((lang) => forbid.forEach((c) => assert.doesNotMatch(row[ANSWER_KEY[lang]], c[lang], lang + ' ' + question)));
  });
});
