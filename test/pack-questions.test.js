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
  const row = engine.demoAnswer('天丼のタレは、なぜ甘辛いのですか？', 2, 'tendon');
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

test('demo-tempura-01 is at pack_version 14 and no spot is shown as confirmed (the shop has not checked the new text)', () => {
  const pack = readJson('demo-tempura-01.json');
  assert.equal(pack.pack_version, 14);
  pack.spots.forEach((spot) => {
    const sv = spot.supervision || {};
    assert.notEqual(sv.supervised, true, spot.qr_code);
    assert.notEqual(sv.confirmed_pack_version, pack.pack_version, spot.qr_code);
  });
});
