/* 出典「登録情報」バッジ（案③、2026-12-06）: デモで登録スポットを表示中の回答に「登録情報」を付けるのは、
   店ごとに分けた回答（byFacility）と、施設のパックの hook（タグの問い）からそのまま辿る回答だけ。
   質問文に「丼」「tendon」「덴돈」があるかにはよらない。定型文（demo_miss）と一般的な話には付けない。
   その回答はどれもパックの本文だけで書いてある（行ごとの照合は PR #12 タスクQの報告）ので grounding は 'registered'。
   描画側: ask-sheet.js の answerBlock / sourceLabelFor はピルを1つだけ出す。registered →「登録情報」、
   both →「登録情報＋AI補足」、ai と未設定 →「AI」。 */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import fs from 'node:fs';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const engine = require('../engine/ask-engine.js');
const LANGS = ['ja', 'en', 'zh', 'ko'];
const REGISTERED = '【登録情報】TENDN5 の本文（テスト用）';
const TENDN5 = 'demo-tempura-01'; // TENDN5 / EBTST7 のパック
const TENPRA = 'sample-tempura-01';

function Q(ja, en, zh, ko) { return { ja, en, zh, ko }; }
const SHRIMP = Q('海老は、何本のることが多いですか？', 'How many shrimp are often on it?', '上面通常有几只虾？', '새우는 몇 마리가 자주 올라가나요?');
const TARE_WHEN = Q('タレは、食べる前にかけるのですか？', 'Is the sauce poured on before you eat?', '酱是在吃之前浇上的吗？', '소스는 먹기 전에 끼얹나요?');
const TARE_WHY = Q('天丼のタレは、なぜ甘辛いのですか？', 'Why is the tendon sauce sweet and savory?', '为什么天丼的酱又甜又咸？', '덴돈의 소스는 왜 달콤짭짤한가요?');
const HOOK_TENDN5 = Q('この天丼の上には、何がのっていますか？', 'What is on top of this tendon?', '这碗天丼上面放着什么？', '이 덴돈 위에는 무엇이 올라가 있나요?');
const HOOK_TENPRA = Q('この天丼は、どういう料理ですか？', 'What kind of dish is this tendon?', '这碗天丼是什么样的料理？', '이 덴돈은 어떤 요리인가요?');
const HOOK_EBTST7 = Q('この定食には、何がついていますか？', 'What comes with this teishoku?', '这份定食配有什么？', '이 정식에는 무엇이 함께 나오나요?');
const TENDON_ERA = Q('天丼は、いつ頃の食べ物だとされますか？', 'When is tendon said to date from?', '天丼一般被认为是什么时候的食物？', '덴돈은 언제쯤의 음식이라고 하나요?');
const TENDON_PREVIEW_HOOK = Q('なぜ天丼は、丼ひとつで食べるようになったのでしょうか？', 'Why did tendon come to be eaten as one bowl?', '为什么天丼变成用一只丼吃？', '덴돈은 왜 그릇 하나로 먹게 되었나요?');
const TEISHOKU_FORMAT = Q('定食は、どういう食事の形ですか？', 'What kind of meal format is a teishoku?', '定食是什么样的用餐形式？', '정식은 어떤 식사 형태인가요?');
const TEISHOKU_RICE = Q('なぜご飯は味付けされていないのですか？', 'Why is the rice served plain?', '为什么米饭不调味？', '왜 밥에는 간을 하지 않나요?');
const MISS_WITH_BOWL = Q('天丼の丼は何で作られていますか？', 'What is the tendon bowl made of?', '天丼的丼是用什么做的？', '덴돈 그릇은 무엇으로 만들었나요?');

/* 描画側で「登録情報」を含むピルになる条件（ask-sheet.js sourceKeyFor） */
const badged = (r) => r.grounding === 'registered' || r.grounding === 'both';

async function ask(question, lang, facilityId, sampleId, registered = true) {
  return engine.askAboutScene({
    question, lang, depth: 1, demo: true, sampleId: sampleId || '',
    registeredText: registered ? REGISTERED : '', facilityId,
  });
}

test('render side shows the 登録情報 pill only for grounding registered/both', () => {
  const src = fs.readFileSync(new URL('../ask-sheet.js', import.meta.url), 'utf8');
  // 「登録情報」を含むキーを選ぶのは sourceKeyFor の registered / both の行だけ
  assert.deepEqual(src.split('\n').filter((l) => /'source_(registered|both)'/.test(l)).map((l) => l.trim()), [
    "if (grounding === 'registered') return 'source_registered';",
    "if (grounding === 'both') return 'source_both';",
  ]);
  assert.ok(!src.includes("t('source_registered')"), 'no second pill for registered');
  const copy = fs.readFileSync(new URL('../ask-copy.js', import.meta.url), 'utf8');
  assert.match(copy, /source_registered: \{ ja: '登録情報', en: 'Registered info', zh: '登记信息', ko: '등록 정보' \}/);
  assert.match(copy, /source_both: \{ ja: '登録情報＋AI補足', en: 'Registered info \+ AI supplement', zh: '登记信息＋AI补充', ko: '등록 정보＋AI 보충' \}/);
});

test('the old question-text rule is gone (no 丼/tendon regex in the engine)', () => {
  const src = fs.readFileSync(new URL('../engine/ask-engine.js', import.meta.url), 'utf8');
  assert.ok(!src.includes('/天丼|tendon|丼/'));
  assert.ok(!/\/[^/\n]*tendon[^/\n]*\/\.test\(/.test(src));
});

test('badge: byFacility answers (TENDN5 shrimp count / tare timing, TENPRA tare) in ja/en/zh/ko', async () => {
  for (const lang of LANGS) {
    for (const [q, fac] of [[SHRIMP, TENDN5], [TARE_WHEN, TENDN5], [TARE_WHY, TENPRA]]) {
      assert.equal(engine.demoAnswer(q[lang], 1, 'tendon', fac).from_pack, 'facility', lang + ' ' + q[lang]);
      const r = await ask(q[lang], lang, fac, 'tendon');
      assert.equal(r.grounding, 'registered', lang + ' ' + q[lang]);
      assert.ok(badged(r));
    }
  }
});

test('badge: Korean TENDN5 byFacility answer is badged even without 丼/tendon in the question', async () => {
  const r = await ask(SHRIMP.ko, 'ko', TENDN5, 'tendon');
  assert.ok(!/丼|tendon|덴돈/.test(SHRIMP.ko));
  assert.equal(r.grounding, 'registered');
  assert.match(r.answer_ko, /새우 두 마리/);
});

test('badge: answers reached from the pack hook (TENDN5, TENPRA, EBTST7) in ja/en/zh/ko', async () => {
  for (const lang of LANGS) {
    for (const [q, fac, sample] of [[HOOK_TENDN5, TENDN5, 'tendon'], [HOOK_TENPRA, TENPRA, 'tendon'], [HOOK_EBTST7, TENDN5, 'teishoku']]) {
      assert.equal(engine.demoAnswer(q[lang], 1, sample, fac).from_pack, 'hook', lang + ' ' + q[lang]);
      const r = await ask(q[lang], lang, fac, sample);
      assert.equal(r.grounding, 'registered', lang + ' ' + q[lang]);
    }
  }
});

test('every pack curiosity_hook with a demo answer is a hook row of its own facility', () => {
  const hooksOf = (node, out = []) => {
    if (node && typeof node === 'object') {
      for (const [k, v] of Object.entries(node)) {
        if (k === 'curiosity_hook' && typeof v === 'string') out.push(v);
        else hooksOf(v, out);
      }
    }
    return out;
  };
  let matched = 0;
  for (const fac of [TENDN5, TENPRA]) {
    const pack = JSON.parse(fs.readFileSync(new URL(`../packs/${fac}.json`, import.meta.url), 'utf8'));
    assert.equal(pack.facility_id, fac);
    for (const hook of hooksOf(pack.spots)) {
      if (!engine.subjectFor(hook)) continue; // 用意した答えの無い hook（デモでは定型文）
      matched++;
      assert.equal(engine.demoAnswer(hook, 1, '', fac).from_pack, 'hook', fac + ' ' + hook);
    }
  }
  assert.ok(matched >= 5, 'TENDN5/EBTST7 (ja/en) と TENPRA (ja/en/zh) の hook が辿れること');
});

test('no badge: general talk in ja/en/zh/ko, even when the question says 丼/tendon/덴돈', async () => {
  const cases = [
    [TENDON_ERA, TENDN5, 'tendon'],            // 天丼の一般論（店のデータにない）
    [TENDON_PREVIEW_HOOK, TENDN5, 'tendon'],   // 確認用ページの hook（パックの hook ではない）
    [TARE_WHY, TENDN5, 'tendon'],              // byFacility は TENPRA だけ。TENDN5 では一般論
    [HOOK_TENDN5, TENPRA, 'tendon'],           // 別の施設の hook の行
    [TEISHOKU_FORMAT, TENDN5, 'teishoku'],     // EBTST7: hook から先の一般論
    [TEISHOKU_RICE, TENDN5, 'teishoku'],       // EBTST7: 店のデータにない一般論
  ];
  for (const lang of LANGS) {
    for (const [q, fac, sample] of cases) {
      assert.equal(engine.demoAnswer(q[lang], 1, sample, fac).from_pack, undefined, lang + ' ' + q[lang]);
      const r = await ask(q[lang], lang, fac, sample);
      assert.equal(r.grounding, 'ai', lang + ' ' + q[lang]);
      assert.ok(!badged(r));
    }
  }
});

test('no badge: demo_miss (fixed text) even with 丼/tendon/덴돈 in the question, ja/en/zh/ko', async () => {
  for (const lang of LANGS) {
    const q = MISS_WITH_BOWL[lang];
    assert.ok(/丼|tendon|덴돈/.test(q));
    assert.equal(engine.demoAnswer(q, 1, 'tendon', TENDN5).demo_miss, true, lang);
    const r = await ask(q, lang, TENDN5, 'tendon');
    assert.equal(r.grounding, 'ai', lang);
    assert.ok(!badged(r));
  }
});

test('no badge: other demo samples and answers without registered info', async () => {
  const bear = engine.sampleHooks('bear');
  for (const lang of LANGS) {
    const r = await ask(bear[lang], lang, TENDN5, 'bear');
    assert.equal(r.grounding, 'ai', 'bear ' + lang);
    const plain = await ask(SHRIMP[lang], lang, TENDN5, 'tendon', false);
    assert.equal(plain.grounding, 'ai', 'no registered ' + lang);
  }
});
