/* タスクQ（PR #12）:
   - 「このタグについて聞く」を廃止し、「この問いを深掘りする」1つにまとめた。タグ（ピンかタグカード）を選んでから押すと、
     選んだタグの名前が pickedTitle / tagTitle で渡り、答えがそのタグの文脈で返る。選ばずに押せばフックの問いそのもの。
     質問→答え→深掘りのチップ→深さ上限まで、この入口だけで完結する（TENDN5 と見本 sushi）。
   - 出典のピルは1つ（registered「登録情報」／both「登録情報＋AI補足」／ai・未設定「AI」）。
   - デモの from_pack の回答（byFacility・施設の hook の行）は、どれもパックの本文だけで書いてあるので grounding は registered。
   jsdom は入れず、ask-sheet-demo-registered.test.js と同じ最小の DOM スタブで実際の ask-sheet.js を vm で読み込む。 */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const engine = createRequire(import.meta.url)('../engine/ask-engine.js');
const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const LANGS = ['ja', 'en', 'zh', 'ko'];
const ANSWER_KEY = { ja: 'answer_ja', en: 'answer', zh: 'answer_zh', ko: 'answer_ko' };
const QUESTION_KEY = { ja: 'q_ja', en: 'q', zh: 'q_zh', ko: 'q_ko' };
const PILL = {
  registered: { ja: '登録情報', en: 'Registered info', zh: '登记信息', ko: '등록 정보' },
  both: { ja: '登録情報＋AI補足', en: 'Registered info + AI supplement', zh: '登记信息＋AI补充', ko: '등록 정보＋AI 보충' },
  ai: { ja: 'AI', en: 'AI', zh: 'AI', ko: 'AI' },
};
const { pickDemoSample } = await import('../engine/translate-engine.js');
const tick = () => new Promise((r) => setTimeout(r, 0));

/* ---------- 最小の DOM スタブ ---------- */
class ClassList {
  constructor(node) { this.node = node; }
  list() { return String(this.node.className || '').split(/\s+/).filter(Boolean); }
  contains(c) { return this.list().includes(c); }
  add(...cs) { const l = this.list(); cs.forEach((c) => { if (!l.includes(c)) l.push(c); }); this.node.className = l.join(' '); }
  remove(...cs) { this.node.className = this.list().filter((c) => !cs.includes(c)).join(' '); }
  toggle(c, force) {
    const on = force === undefined ? !this.contains(c) : !!force;
    if (on) this.add(c); else this.remove(c);
    return on;
  }
}

class Node {
  constructor(tag) {
    this.tagName = String(tag).toUpperCase();
    this.children = [];
    this.parentNode = null;
    this.className = '';
    this.id = '';
    this.attrs = {};
    this.dataset = {};
    this.style = {};
    this.hidden = false;
    this.listeners = {};
    this.text = '';
    this.classList = new ClassList(this);
    this.scrollTop = 0;
    this.value = '';
  }
  get textContent() { return this.text + this.children.map((c) => c.textContent).join(''); }
  set textContent(v) { this.children.forEach((c) => { c.parentNode = null; }); this.children = []; this.text = String(v); }
  set innerHTML(v) { this.children = []; this.text = ''; this.html = String(v); }
  get innerHTML() { return this.html || ''; }
  get lastElementChild() { return this.children[this.children.length - 1] || null; }
  appendChild(c) { if (c.parentNode) c.remove(); c.parentNode = this; this.children.push(c); return c; }
  append(...cs) { cs.forEach((c) => this.appendChild(c)); }
  replaceChildren(...cs) { this.children.forEach((c) => { c.parentNode = null; }); this.children = []; this.text = ''; this.append(...cs); }
  remove() { if (this.parentNode) { const p = this.parentNode; p.children = p.children.filter((c) => c !== this); this.parentNode = null; } }
  insertAdjacentElement(_where, c) { if (this.parentNode) this.parentNode.appendChild(c); return c; }
  setAttribute(k, v) { this.attrs[k] = String(v); }
  getAttribute(k) { return k in this.attrs ? this.attrs[k] : null; }
  hasAttribute(k) { return k in this.attrs; }
  removeAttribute(k) { delete this.attrs[k]; }
  addEventListener(type, fn) { (this.listeners[type] = this.listeners[type] || []).push(fn); }
  removeEventListener() {}
  click() { (this.listeners.click || []).forEach((fn) => fn({ target: this })); }
  focus() {}
  select() {}
  getBoundingClientRect() { return { top: 0, left: 0, width: 0, height: 0, bottom: 0, right: 0 }; }
  matches(sel) {
    if (sel.includes(',')) return sel.split(',').some((s) => this.matches(s.trim()));
    if (sel.startsWith('.')) return this.classList.contains(sel.slice(1));
    if (sel.startsWith('#')) return this.id === sel.slice(1);
    const attr = sel.match(/^\[([\w-]+)\]$/);
    if (attr) {
      if (this.hasAttribute(attr[1])) return true;
      const data = attr[1].match(/^data-(.+)$/);
      return !!data && data[1].replace(/-(\w)/g, (_m, c) => c.toUpperCase()) in this.dataset;
    }
    return this.tagName === sel.toUpperCase();
  }
  all() { return this.children.flatMap((c) => [c, ...c.all()]); }
  querySelectorAll(sel) { return sel.includes(' ') ? [] : this.all().filter((n) => n.matches(sel)); }
  querySelector(sel) { return this.querySelectorAll(sel)[0] || null; }
  closest(sel) { let n = this; while (n) { if (n.matches && n.matches(sel)) return n; n = n.parentNode; } return null; }
}

/* ask-sheet.js のボタンは innerHTML = icon + '<span></span>' のあと span に文言を入れる。その span だけを作る */
Object.defineProperty(Node.prototype, 'innerHTML', {
  get() { return this.html || ''; },
  set(v) {
    this.children = [];
    this.text = '';
    this.html = String(v);
    if (this.html.endsWith('<span></span>')) this.appendChild(new Node('span'));
  },
});

function makeDocument() {
  const body = new Node('body');
  return {
    body,
    documentElement: new Node('html'),
    readyState: 'complete',
    activeElement: null,
    createElement: (tag) => new Node(tag),
    getElementById: (id) => body.all().find((n) => n.id === id) || null,
    querySelector: () => null,
    querySelectorAll: () => [],
    addEventListener() {},
  };
}

function loadInto(ctx, file) {
  vm.runInContext(fs.readFileSync(path.join(ROOT, file), 'utf8'), ctx, { filename: file });
}

/* '#tag-cards .tag-card' と '#tag-cards .tag-card.is-picked'（ask-sheet.js が使う形）だけを引ける document */
function withTagQueries(document) {
  const cards = () => {
    const box = document.getElementById('tag-cards');
    return box ? box.children.filter((c) => c.classList.contains('tag-card')) : [];
  };
  document.querySelectorAll = (sel) => {
    if (sel === '#tag-cards .tag-card') return cards();
    if (sel === '#tag-cards .tag-card.is-picked') return cards().filter((c) => c.classList.contains('is-picked'));
    return [];
  };
  document.querySelector = (sel) => document.querySelectorAll(sel)[0] || null;
  return document;
}

/* 結果を表示中のページを作る。source: 'tendn5'（デモの登録スポット）か見本の id（'sushi' など） */
function pageFor(lang, source, opts = {}) {
  const demo = opts.demo !== false;
  const document = withTagQueries(makeDocument());
  const ctx = { document, console, setTimeout, clearTimeout, Promise };
  ctx.window = ctx;
  ctx.globalThis = ctx;
  vm.createContext(ctx);
  ['ask-copy.js', 'engine/ask-engine.js', 'pack-loader.js'].forEach((f) => loadInto(ctx, f));
  const pack = JSON.parse(fs.readFileSync(path.join(ROOT, 'packs/demo-tempura-01.json'), 'utf8'));
  let result;
  let spot = null;
  if (source === 'tendn5') {
    const P = ctx.CultureLensPacks;
    spot = pack.spots.find((s) => s.qr_code === 'TENDN5');
    const d = P.decideDisplay({ spot, lang, defaultLang: pack.facility.default_lang, packVersion: pack.pack_version });
    result = P.contentToResult(d.content, spot, pack.pack_version);
  } else {
    const picked = pickDemoSample({ sushi: '寿司', bear: '熊' }[source]);
    result = { ...picked.result, source: 'demo', sample_id: picked.id };
  }
  const field = (obj, key) => (lang === 'en' ? obj[key] : obj[key + '_' + lang]) || obj[key];
  // main.js renderTexts と同じ形のタグカードとフック
  const cards = new Node('div');
  cards.id = 'tag-cards';
  (result.tags || []).forEach((tag, i) => {
    const card = new Node('div');
    card.className = 'tag-card';
    card.dataset.tagIndex = String(i);
    card.dataset.objectName = field(tag, 'title');
    const h = new Node('h3');
    h.textContent = field(tag, 'title');
    const p = new Node('p');
    p.textContent = field(tag, 'description');
    card.append(h, p);
    cards.appendChild(card);
  });
  const gap = new Node('div');
  gap.id = 'gap-box';
  const hook = new Node('p');
  hook.id = 'hook-text';
  hook.textContent = field(result, 'curiosity_hook');
  gap.appendChild(hook);
  document.body.append(cards, gap);
  ctx.CultureLensPage = {
    isDemo: () => demo,
    getLang: () => lang,
    getResult: () => result,
    getSpot: () => spot,
    hasKey: () => false,
    facilityId: () => (source === 'tendn5' ? pack.facility_id : ''),
  };
  loadInto(ctx, 'ask-sheet.js');
  const thread = () => document.getElementById('ask-thread');
  return {
    ctx, document, result, cards, gap, thread,
    hookButton: () => gap.querySelector('.ask-entry-hook'),
    tapCard: (i) => cards.listeners.click.forEach((fn) => fn({ target: cards.children[i].children[0] })),
    async press() { this.hookButton().click(); await tick(); },
    async tapChip(n = 0) {
      const chip = thread().querySelectorAll('.ask-chip')[n];
      thread().listeners.click.forEach((fn) => fn({ target: chip }));
      await tick();
      return chip.dataset.question;
    },
    asked: () => thread().querySelectorAll('.ask-previous').map((p) => p.textContent),
    answer: () => thread().querySelector('.ask-answer-body').textContent,
    pills: () => thread().querySelectorAll('.ask-source').map((p) => p.textContent),
    chips: () => thread().querySelectorAll('.ask-chip').map((c) => c.dataset.question),
  };
}

/* 深掘りのチップを上限まで辿る。各段で答えがあり（定型文でない）、最後は depth_end が出てチップが無い。
   last < 3 は、用意した答えがその段で終わる行（チップが無く、上限の文も出ない。自由入力はできる） */
async function drillToEnd(page, lang, where, last = 3) {
  for (let depth = 2; depth <= last; depth++) {
    assert.ok(page.chips().length > 0, where + ' d' + (depth - 1) + ' chips');
    const q = await page.tapChip(0);
    assert.ok(page.asked().some((t) => t.endsWith(q)), where + ' asked ' + q);
    assert.equal(page.thread().querySelector('.ask-depth').textContent, page.ctx.CultureLensAskCopy.fill(lang, 'depth', { n: depth }), where);
    assert.notEqual(page.answer(), page.ctx.CultureLensAskCopy.t(lang, 'empty_title'));
    assert.ok(!/デモでは、用意した質問にだけ|only the prepared questions|只能回答准备好|준비한 질문에만/.test(page.answer()), where + ' d' + depth + ' miss');
  }
  assert.equal(page.chips().length, 0, where + ' no chips at the cap');
  const end = page.thread().querySelector('.ask-depth-end');
  if (last === 3) assert.equal(end.textContent, page.ctx.CultureLensAskCopy.t(lang, 'depth_end'), where);
  else assert.equal(end, null, where);
}

test('the per-tag "ask about this tag" button is gone; only the hook button remains (ja/en/zh/ko)', () => {
  LANGS.forEach((lang) => {
    ['tendn5', 'sushi'].forEach((source) => {
      const page = pageFor(lang, source);
      assert.equal(page.cards.all().filter((n) => n.classList.contains('ask-entry-tag')).length, 0, lang + ' ' + source);
      assert.equal(page.document.body.all().filter((n) => n.classList.contains('ask-entry')).length, 1, lang + ' ' + source);
      const btn = page.hookButton();
      assert.ok(btn, lang + ' ' + source);
      assert.equal(btn.children[0].textContent, page.ctx.CultureLensAskCopy.t(lang, 'ask_hook'));
    });
  });
  const copySrc = fs.readFileSync(path.join(ROOT, 'ask-copy.js'), 'utf8');
  const sheetSrc = fs.readFileSync(path.join(ROOT, 'ask-sheet.js'), 'utf8');
  const cssSrc = fs.readFileSync(path.join(ROOT, 'css/ask-sheet.css'), 'utf8');
  assert.ok(!/\bask_tag\b|\bfrom_tag\b/.test(copySrc));
  assert.ok(!/ask_tag|ask-entry-tag|ensureTagButtons|openFrom\('tag'|origin === 'tag'/.test(sheetSrc));
  assert.ok(!cssSrc.includes('.ask-entry-tag'));
});

test('tag cards: tapping picks one (is-picked), tapping again clears it', () => {
  const page = pageFor('ja', 'tendn5');
  const picked = () => page.cards.children.map((c) => c.classList.contains('is-picked'));
  page.tapCard(1);
  assert.deepEqual(picked(), [false, true]);
  page.tapCard(0);
  assert.deepEqual(picked(), [true, false]);
  page.tapCard(0);
  assert.deepEqual(picked(), [false, false]);
});

test('photo pin pick (main.js pickTagAt) then the hook button asks about that tag; buttons/links inside a card do not toggle it', async () => {
  for (const lang of LANGS) {
    const page = pageFor(lang, 'tendn5');
    const card = page.cards.children[1];
    // main.js pickTagAt と同じ操作: 全カードの is-picked を外し、ピンのカードに付けて tabIndex = -1
    page.cards.children.forEach((c) => c.classList.remove('is-picked'));
    card.classList.add('is-picked');
    card.tabIndex = -1;
    card.setAttribute('tabindex', '-1'); // 実 DOM では属性も付く
    page.ctx.CultureLensAsk.sync(); // is-picked の変化で MutationObserver から呼ばれる
    assert.equal(card.tabIndex, 0, lang + ' picked card stays in the tab order');
    assert.ok(card.classList.contains('is-picked'), lang + ' sync keeps the pin pick');
    // カード内のボタン・リンクを押しても選択は切り替わらない
    ['button', 'a'].forEach((tag) => {
      const inner = new card.constructor(tag);
      card.appendChild(inner);
      page.cards.listeners.click.forEach((fn) => fn({ target: inner }));
      inner.remove();
      assert.ok(card.classList.contains('is-picked'), lang + ' ' + tag + ' inside the card');
    });
    await page.press();
    const fac = 'demo-tempura-01';
    const entry = engine.demoTagEntry('tendon', 1, fac);
    assert.ok(page.asked()[0].endsWith(entry.first[QUESTION_KEY[lang]]), lang + ' ' + page.asked()[0]);
    assert.equal(page.answer(), engine.demoAnswer(entry.first.q_ja, 1, 'tendon', fac)[ANSWER_KEY[lang]], lang);
  }
});

test('TENDN5 (demo, registered): hook with no tag, with 天丼, with タレ — answers in that tag’s context, drill to the cap (ja/en/zh/ko)', async () => {
  const fac = 'demo-tempura-01';
  for (const lang of LANGS) {
    const hookRow = engine.demoAnswer(engine.demoTagEntry('tendon', 0, fac).first.q_ja, 1, 'tendon', fac);
    const tareRow = engine.demoAnswer(engine.demoTagEntry('tendon', 1, fac).first.q_ja, 1, 'tendon', fac);
    /* タレのタグ: 用意した行（tendon[1]）の次の行（[3][4]）は hook からは3段目の行で、その先のチップを持たない。2段目で終わる */
    for (const [tag, row, pill, last] of [[-1, hookRow, 'registered', 3], [0, hookRow, 'registered', 3], [1, tareRow, 'ai', 2]]) {
      const page = pageFor(lang, 'tendn5');
      const where = lang + ' tag' + tag;
      if (tag >= 0) page.tapCard(tag);
      await page.press();
      assert.equal(page.answer(), row[ANSWER_KEY[lang]], where);
      assert.deepEqual(page.pills(), [PILL[pill][lang]], where);
      if (tag >= 0) {
        // 選んだタグの名前が質問の対象になる
        assert.equal(page.ctx.document.getElementById('ask-sheet').querySelector('.ask-target-label').textContent, page.cards.children[tag].dataset.objectName, where);
      }
      await drillToEnd(page, lang, where, last);
    }
    // タレのタグの答えは、パックのタグ「タレ」の文脈（醤油・みりん・出汁）
    assert.match(tareRow.answer_ja, /醤油・みりん・出汁/);
  }
});

test('sushi sample (demo): hook with no tag, with 酢飯, with ネタ — the picked tag’s prepared question, then its siblings, to the cap (ja/en/zh/ko)', async () => {
  for (const lang of LANGS) {
    for (const tag of [-1, 0, 1]) {
      const page = pageFor(lang, 'sushi');
      const where = lang + ' sushi tag' + tag;
      if (tag >= 0) page.tapCard(tag);
      await page.press();
      const entry = tag >= 0 ? engine.demoTagEntry('sushi', tag) : null;
      const first = entry ? entry.first[QUESTION_KEY[lang]] : engine.sampleHooks('sushi')[lang];
      assert.ok(page.asked()[0].endsWith(first), where + ' ' + page.asked()[0]);
      assert.equal(page.answer(), engine.demoAnswer(first, 1, 'sushi')[ANSWER_KEY[lang]], where);
      assert.deepEqual(page.pills(), [PILL.ai[lang]], where);
      if (entry) {
        const title = page.cards.children[tag].dataset.objectName;
        assert.ok(first.includes(lang === 'en' ? title.replace(/^the /i, '').toLowerCase() : title) || first.toLowerCase().includes(title.replace(/^the /i, '').toLowerCase()), where + ' ' + first);
        // 最初の答えの候補の先頭は、同じタグの残りの質問
        assert.deepEqual(page.chips().slice(0, 2), entry.follow.map((c) => c[QUESTION_KEY[lang]]), where);
      }
      await drillToEnd(page, lang, where);
    }
  }
});

test('source pill: one pill per answer, registered / both / ai in ja/en/zh/ko; report label follows the same rule', () => {
  LANGS.forEach((lang) => {
    const page = pageFor(lang, 'tendn5');
    const label = page.ctx.CultureLensAsk.sourceLabelFor;
    assert.equal(label({ grounding: 'registered' }), PILL.registered[lang]);
    assert.equal(label({ grounding: 'both' }), PILL.both[lang]);
    assert.equal(label({ grounding: 'ai' }), PILL.ai[lang]);
    assert.equal(label({}), PILL.ai[lang]);
    // 確認用ページの answer は grounding: 'both' の回答。ピルは1つで「登録情報＋AI補足」
    const doc = makeDocument();
    const ctx = { document: doc, console, setTimeout, clearTimeout, Promise, URLSearchParams, location: { search: '?s=answer&lang=' + lang } };
    ctx.window = ctx;
    ctx.globalThis = ctx;
    vm.createContext(ctx);
    doc.body.setAttribute('data-ask-preview', '1');
    ['ask-copy.js', 'engine/ask-engine.js', 'ask-sheet.js'].forEach((f) => loadInto(ctx, f));
    ctx.CultureLensAsk.preview('answer');
    const pills = doc.getElementById('ask-thread').querySelectorAll('.ask-source').map((p) => p.textContent);
    assert.deepEqual(pills, [PILL.both[lang]], lang);
  });
});

test('every from_pack demo answer (byFacility and pack hook rows) is grounding registered; misses, general talk, samples and no-registered are ai', async () => {
  /* 照合の結果（パックの本文だけで書いた答え）: tendon[1]@sample-tempura-01, tendon[4]@demo-tempura-01, tendon[6]@demo-tempura-01,
     tendon[7]@demo-tempura-01（TENDN5 hook）, teishoku[0]@demo-tempura-01（EBTST7 hook）, tendon[8]@sample-tempura-01（TENPRA hook） */
  const rows = [];
  const Q = {
    'tendon/1': '天丼のタレは、なぜ甘辛いのですか？',
    'tendon/4': 'タレは、食べる前にかけるのですか？',
    'tendon/6': '海老は、何本のることが多いですか？',
    'tendon/7': 'この天丼の上には、何がのっていますか？',
    'tendon/8': 'この天丼は、どういう料理ですか？',
    'teishoku/0': 'この定食には、何がついていますか？',
  };
  /* 各行の質問の4言語（ask-engine.js の行の q と同じ文） */
  const QL = {
    '天丼のタレは、なぜ甘辛いのですか？': ['Why is the tendon sauce sweet and savory?', '为什么天丼的酱又甜又咸？', '덴돈의 소스는 왜 달콤짭짤한가요?'],
    'タレは、食べる前にかけるのですか？': ['Is the sauce poured on before you eat?', '酱是在吃之前浇上的吗？', '소스는 먹기 전에 끼얹나요?'],
    '海老は、何本のることが多いですか？': ['How many shrimp are often on it?', '上面通常有几只虾？', '새우는 몇 마리가 자주 올라가나요?'],
    'この天丼の上には、何がのっていますか？': ['What is on top of this tendon?', '这碗天丼上面放着什么？', '이 덴돈 위에는 무엇이 올라가 있나요?'],
    'この天丼は、どういう料理ですか？': ['What kind of dish is this tendon?', '这碗天丼是什么样的料理？', '이 덴돈은 어떤 요리인가요?'],
    'この定食には、何がついていますか？': ['What comes with this teishoku?', '这份定食配有什么？', '이 정식에는 무엇이 함께 나오나요?'],
  };
  const langQuestion = (_id, ja, lang) => QL[ja][['en', 'zh', 'ko'].indexOf(lang)];
  const expectPack = [['tendon/1', 'sample-tempura-01'], ['tendon/4', 'demo-tempura-01'], ['tendon/6', 'demo-tempura-01'], ['tendon/7', 'demo-tempura-01'], ['teishoku/0', 'demo-tempura-01'], ['tendon/8', 'sample-tempura-01']];
  for (const [key, fac] of expectPack) {
    const id = key.split('/')[0];
    const row = engine.demoAnswer(Q[key], 1, id, fac);
    assert.ok(row.from_pack, key + ' ' + fac);
    rows.push(key);
    // 4言語の質問文どれでも同じ
    const q4 = engine.demoAnswer(Q[key], 1, id, fac);
    for (const lang of LANGS) {
      // 質問は表示言語の文（q4 の行の質問文。ja の文から行を引き、その行の各言語の質問で聞き直す）
      const question = { ja: Q[key] }[lang] || engine.demoAnswer(Q[key], 1, id, fac) && langQuestion(id, Q[key], lang);
      const r = await engine.askAboutScene({ question, lang, depth: 1, demo: true, sampleId: id, registeredText: 'x', facilityId: fac });
      assert.equal(r.grounding, 'registered', key + ' ' + fac + ' ' + lang);
      assert.equal(r.answer_ja, q4.answer_ja, key + ' ' + lang);
    }
  }
  assert.equal(rows.length, 6);
  // 一般論・別施設・定型文・見本・登録情報なしは ai
  const plain = [
    ['天丼は、いつ頃の食べ物だとされますか？', 'tendon', 'demo-tempura-01', 'x'],
    ['天丼のタレは、なぜ甘辛いのですか？', 'tendon', 'demo-tempura-01', 'x'],
    ['この天丼の上には、何がのっていますか？', 'tendon', 'sample-tempura-01', 'x'],
    ['天丼の丼は何で作られていますか？', 'tendon', 'demo-tempura-01', 'x'],
    [engine.sampleHooks('bear').ja, 'bear', 'demo-tempura-01', 'x'],
    [engine.sampleHooks('sushi').ja, 'sushi', 'demo-tempura-01', 'x'],
    ['この天丼の上には、何がのっていますか？', 'tendon', 'demo-tempura-01', ''],
  ];
  for (const lang of LANGS) {
    for (const [q, id, fac, reg] of plain) {
      const r = await engine.askAboutScene({ question: q, lang, depth: 1, demo: true, sampleId: id, registeredText: reg, facilityId: fac });
      assert.equal(r.grounding, 'ai', lang + ' ' + q + ' ' + fac + ' ' + (reg ? 'reg' : 'noreg'));
    }
  }
});

/* 2026-12-08 JOE（Xperia、熊デモ）: 深掘りの候補を押すと、次の候補に前に押した質問と同じものが出た。
   質問シートは、それまでに聞いた質問（いま答えた質問を含む）を候補から外す（ask-sheet.js nextChipsFor）。
   ここでは実際の ask-sheet.js を動かし、フック／各タグから候補の押し方をすべて辿って、出た候補が既に聞いた質問と
   重ならないこと（空白・括弧・句読点の違いも同じ質問とみなす）を確かめる。 */
const askNorm = (s) => String(s || '').replace(/[\s「」『』“”‘’"'、。，,．.？?！!・：:（）()]/g, '').toLowerCase();

async function walkAllChipPaths(lang, source, tag, where) {
  let paths = 0;
  async function replay(seq) {
    const page = pageFor(lang, source);
    if (tag >= 0) page.tapCard(tag);
    await page.press();
    for (const n of seq) await page.tapChip(n);
    return page;
  }
  async function visit(seq) {
    const page = await replay(seq);
    const prefix = page.ctx.CultureLensAskCopy.t(lang, 'previous');
    const asked = page.asked().map((t) => askNorm(t.slice(prefix.length)));
    const chips = page.chips();
    const here = where + ' path ' + JSON.stringify(seq) + ' asked ' + page.asked().join(' / ');
    assert.ok(!/デモでは、用意した質問にだけ|only the prepared questions|只能回答准备好|준비한 질문에만/.test(page.answer()), here + ' miss');
    for (const c of chips) assert.equal(asked.includes(askNorm(c)), false, here + ' → chip repeats an asked question: ' + c);
    assert.equal(new Set(chips.map(askNorm)).size, chips.length, here + ' duplicate chips');
    if (!chips.length) { paths++; return; }
    for (let i = 0; i < chips.length; i++) await visit(seq.concat([i]));
  }
  await visit([]);
  return paths;
}

test('deeper dive never offers a question already asked: bear hook and each bear tag (ja/en/zh/ko)', async () => {
  let paths = 0;
  for (const lang of LANGS) {
    for (const tag of [-1, 0, 1, 2]) paths += await walkAllChipPaths(lang, 'bear', tag, lang + ' bear tag' + tag);
  }
  assert.ok(paths >= 16, 'paths ' + paths);
});

test('deeper dive never offers a question already asked: TENDN5 hook and each tag (ja/en/zh/ko)', async () => {
  let paths = 0;
  for (const lang of LANGS) {
    for (const tag of [-1, 0, 1]) paths += await walkAllChipPaths(lang, 'tendn5', tag, lang + ' TENDN5 tag' + tag);
  }
  assert.ok(paths >= 12, 'paths ' + paths);
});

/* nextChipsFor（純関数）: 外し方・補い方・上限の案内 */
test('nextChipsFor drops asked questions in any language, refills from unasked prepared questions in the demo, else shows the end note', () => {
  const page = pageFor('ja', 'bear');
  // vm の別の realm の値なので、JSON で写してから比べる
  const next = (s) => JSON.parse(JSON.stringify(page.ctx.CultureLensAsk.nextChipsFor(s)));
  const hooks = engine.sampleHooks('bear');
  const hookRow = engine.demoAnswer(hooks.ja, 1, 'bear');
  const [a, b] = hookRow.next_questions;
  // 聞いた質問が英語、候補の照合は全言語。括弧・句読点・空白の違いも同じ質問
  let r = next({ depth: 2, chips: [a, b], asked: [hooks.ja, a.q], demo: true, subject: 'bear' });
  assert.deepEqual(r.chips, [b]);
  assert.equal(r.exhausted, false);
  r = next({ depth: 2, chips: [a, b], asked: [a.q_ja.replace(/、/g, '').replace('？', '?') + ' ', b.q_ko], demo: true, subject: 'bear' });
  assert.equal(r.chips.length > 0, true, 'refilled');
  assert.equal(r.refilled, true);
  for (const c of r.chips) assert.ok(![a.q_ja, b.q_ja].includes(c.q_ja), c.q_ja);
  // 補った候補も、聞いたことのある質問は出さない
  const everything = [];
  for (let i = 0; i < 40; i++) {
    const more = next({ depth: 2, chips: [a], asked: [a.q_ja].concat(everything), demo: true, subject: 'bear' });
    if (!more.chips.length) { assert.equal(more.exhausted, true); break; }
    more.chips.forEach((c) => { assert.equal(everything.includes(c.q_ja), false, c.q_ja); everything.push(c.q_ja); });
  }
  assert.ok(everything.length >= 10, 'refill walks the prepared questions: ' + everything.length);
  // デモでない（AI）: 外すだけ。全部外れたら上限の案内。元から候補が無ければ何も出さない（従来どおり）
  r = next({ depth: 1, chips: [{ q: 'What is X?', q_ja: '「X」は何ですか？' }], asked: ['Xは何ですか'], demo: false });
  assert.deepEqual(r.chips, []);
  assert.equal(r.exhausted, true);
  r = next({ depth: 1, chips: [], asked: ['Q'], demo: false });
  assert.deepEqual(r, { chips: [], refilled: false, exhausted: false });
  r = next({ depth: 1, chips: [{ q: 'A?' }, { q: 'B?' }], asked: ['C?'], demo: false });
  assert.deepEqual(r.chips.map((c) => c.q), ['A?', 'B?']);
  // depth 1 はタグの残りの質問（follow）を前に置く（従来の withFollow と同じ）
  const entry = engine.demoTagEntry('bear', 1);
  const first = engine.demoAnswer(entry.first.q_ja, 1, 'bear');
  r = next({ depth: 1, follow: entry.follow, chips: first.next_questions, asked: [entry.first.q_ja], demo: true, subject: 'bear' });
  assert.deepEqual(r.chips.slice(0, 2).map((c) => c.q_ja), entry.follow.map((c) => c.q_ja));
  // 上限の段（depth 3）では補わない
  r = next({ depth: 3, chips: [a], asked: [a.q_ja], demo: true, subject: 'bear' });
  assert.deepEqual(r, { chips: [], refilled: false, exhausted: false });
  // submit はこの関数で候補を決め、上限の案内は chipsExhausted でも出す
  const sheetSrc = fs.readFileSync(path.join(ROOT, 'ask-sheet.js'), 'utf8');
  assert.match(sheetSrc, /var next = nextChipsFor\(\{/);
  assert.match(sheetSrc, /chipsExhausted: next\.exhausted/);
  assert.match(sheetSrc, /turn\.depth >= DEPTH_MAX \|\| turn\.chipsExhausted/);
});

/* 熊のタグ・字幕・キャプション・フック・質問シートの質問と回答に、写真で見えないホクレンのマークを出さない */
test('bear: three tags (bear, houseplant, shoji) and no Hokuren anywhere in tags, subtitles, caption, hook, or the ask sheet', async () => {
  const NG = /Hokuren|ホクレン|北联|호쿠렌/;
  const { MOCK_RESULT } = await import('../engine/translate-engine.js');
  assert.deepEqual(MOCK_RESULT.tags.map((t) => [t.title, t.title_ja, t.title_zh, t.title_ko]), [
    ['Carved wooden bear', '木彫りの熊', '木雕熊', '나무 곰 조각'],
    ['Houseplant', '観葉植物', '观叶植物', '관엽식물'],
    ['Shoji screen', '障子', '障子纸门', '쇼지 문'],
  ]);
  for (const [k, v] of Object.entries(MOCK_RESULT)) {
    if (typeof v === 'string') assert.doesNotMatch(v, NG, k);
  }
  for (const tag of MOCK_RESULT.tags) for (const [k, v] of Object.entries(tag)) if (typeof v === 'string') assert.doesNotMatch(v, NG, tag.title + ' ' + k);
  const i18n = fs.readFileSync(path.join(ROOT, 'i18n.js'), 'utf8');
  const cap = i18n.slice(i18n.indexOf('demo_bear_caption:'), i18n.indexOf('},', i18n.indexOf('demo_bear_caption:')));
  assert.ok(cap.includes('観葉植物'), cap);
  assert.doesNotMatch(cap, NG);
  // 質問シート: フック・シーン入口・タグ入口から辿れる熊の問いと答えすべて（4言語）
  const hooks = engine.sampleHooks('bear');
  const start = [hooks.ja, ...engine.demoEntryChips('bear', 'scene').map((c) => c.q_ja)];
  for (let i = 0; i < 3; i++) {
    const e = engine.demoTagEntry('bear', i);
    start.push(e.first.q_ja, ...e.follow.map((c) => c.q_ja));
  }
  const seen = new Set();
  const queue = [...start];
  while (queue.length) {
    const q = queue.shift();
    if (seen.has(q)) continue;
    seen.add(q);
    const row = engine.demoAnswer(q, 1, 'bear');
    assert.notEqual(row.demo_miss, true, q);
    for (const t of [q, row.answer, row.answer_ja, row.answer_zh, row.answer_ko, hooks.en, hooks.zh, hooks.ko]) assert.doesNotMatch(String(t), NG, q + ' -> ' + t);
    for (const c of row.next_questions) {
      for (const t of [c.q, c.q_ja, c.q_zh, c.q_ko]) assert.doesNotMatch(String(t), NG, q + ' -> ' + t);
      queue.push(c.q_ja);
    }
  }
  assert.ok(seen.size >= 19, 'seen ' + seen.size);
  // タグ1（replies 12〜14）は観葉植物の質問
  const plant = engine.demoTagEntry('bear', 1);
  [plant.first, ...plant.follow].forEach((c) => {
    assert.ok(c.q_ja.includes('観葉植物'), c.q_ja);
    assert.ok(c.q.toLowerCase().includes('houseplant'), c.q);
    assert.ok(c.q_zh.includes('观叶植物'), c.q_zh);
    assert.ok(c.q_ko.includes('관엽식물'), c.q_ko);
  });
});
