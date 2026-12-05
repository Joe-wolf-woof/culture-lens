/* ?demo=1&s=TENDN5 相当: デモ中に登録スポット（見本 id なし）の質問シートを開くと、
   タグ入口に tag_q_* の3つの問いが出て、タップすると回答が返る（ja/en/zh/ko）。
   jsdom は入れず、最小の DOM スタブで実際の ask-sheet.js を vm で読み込む。 */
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
const MISS = {
  ja: 'デモでは、用意した質問にだけ答えられます。',
  en: 'In the demo, only the prepared questions can be answered.',
  zh: '演示里只能回答准备好的问题。',
  ko: '데모에서는 준비한 질문에만 답할 수 있습니다.',
};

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
  focus() {}
  select() {}
  getBoundingClientRect() { return { top: 0, left: 0, width: 0, height: 0, bottom: 0, right: 0 }; }
  matches(sel) {
    if (sel.startsWith('.')) return this.classList.contains(sel.slice(1));
    if (sel.startsWith('#')) return this.id === sel.slice(1);
    const attr = sel.match(/^\[([\w-]+)\]$/);
    if (attr) return this.hasAttribute(attr[1]);
    return this.tagName === sel.toUpperCase();
  }
  all() { return this.children.flatMap((c) => [c, ...c.all()]); }
  querySelectorAll(sel) { return sel.includes(' ') ? [] : this.all().filter((n) => n.matches(sel)); }
  querySelector(sel) { return this.querySelectorAll(sel)[0] || null; }
  closest(sel) { let n = this; while (n) { if (n.matches && n.matches(sel)) return n; n = n.parentNode; } return null; }
}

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

/* ---------- TENDN5 を、main.js と同じ経路（decideDisplay → contentToResult）で結果にする ---------- */
function openSheetFor(lang, origin) {
  const document = makeDocument();
  const ctx = { document, console, setTimeout, clearTimeout, Promise };
  ctx.window = ctx;
  ctx.globalThis = ctx;
  vm.createContext(ctx);
  ['ask-copy.js', 'engine/ask-engine.js', 'pack-loader.js'].forEach((f) => loadInto(ctx, f));
  const P = ctx.CultureLensPacks;
  const pack = JSON.parse(fs.readFileSync(path.join(ROOT, 'packs/demo-tempura-01.json'), 'utf8'));
  const spot = pack.spots.find((s) => s.qr_code === 'TENDN5');
  const d = P.decideDisplay({ spot, lang, defaultLang: pack.facility.default_lang, packVersion: pack.pack_version });
  const result = P.contentToResult(d.content, spot, pack.pack_version);
  assert.equal(result.source, 'registered');
  assert.equal(result.sample_id, undefined, 'TENDN5 has no sample id');
  ctx.CultureLensPage = {
    isDemo: () => true,
    getLang: () => lang,
    getResult: () => result,
    getSpot: () => spot,
    hasKey: () => false,
    facilityId: () => pack.facility_id,
  };
  loadInto(ctx, 'ask-sheet.js');
  const opener = new Node('button');
  if (origin === 'tag') ctx.CultureLensAsk.openFrom('tag', opener, { tagTitle: result.tags[0].title, tagBody: result.tags[0].description, index: 0 });
  else ctx.CultureLensAsk.openFrom('scene', opener);
  const sheet = document.getElementById('ask-sheet');
  const thread = document.getElementById('ask-thread');
  return { ctx, sheet, thread, result };
}

test('demo + registered spot TENDN5 (no sample id): tag entry shows the three tag_q_* chips in each language', () => {
  LANGS.forEach((lang) => {
    const { ctx, sheet, thread, result } = openSheetFor(lang, 'tag');
    assert.equal(sheet.hidden, false, lang);
    const chips = thread.querySelectorAll('.ask-chip');
    assert.equal(chips.length, 3, lang + ' chip count');
    const expected = ctx.CultureLensAsk.seedChipsFor({ demo: false, origin: 'tag', tagTitle: result.tags[0].title }, lang).map((s) => s.question);
    chips.forEach((chip, i) => {
      const label = chip.textContent;
      assert.ok(label.length > 0, lang);
      assert.ok(!label.includes('{x}'), lang + ' ' + label);
      assert.equal(label, chip.dataset.question, lang);
      assert.equal(chip.dataset.question, expected[i], lang);
    });
  });
});

test('demo + registered spot TENDN5: scene entry shows the same questions as without the demo', () => {
  LANGS.forEach((lang) => {
    const { ctx, thread } = openSheetFor(lang, 'scene');
    const got = thread.querySelectorAll('.ask-chip').map((c) => c.dataset.question);
    // vm の別 realm の配列なので、こちらの配列に写してから比べる
    const expected = Array.from(ctx.CultureLensAsk.seedChipsFor({ demo: false, origin: 'scene' }, lang), (s) => s.question);
    assert.ok(got.length >= 1, lang);
    assert.deepEqual(got, expected, lang);
  });
});

test('demo + registered spot TENDN5: tapping a tag chip sends it and an answer comes back (not an error)', async () => {
  for (const lang of LANGS) {
    const { thread } = openSheetFor(lang, 'tag');
    const chip = thread.querySelector('.ask-chip');
    const question = chip.dataset.question;
    thread.listeners.click.forEach((fn) => fn({ target: chip }));
    await new Promise((r) => setTimeout(r, 0));
    assert.equal(thread.querySelector('.ask-error'), null, lang);
    const answer = thread.querySelector('.ask-answer');
    assert.ok(answer, lang + ' has an answer block');
    const text = answer.textContent;
    assert.ok(text.includes(MISS[lang]), lang + ' gets the fixed demo reply: ' + text);
    // 定型文は登録情報を使っていないので、出典は「登録情報」にしない
    const row = await engine.askAboutScene({ question, lang, depth: 1, demo: true, sampleId: '', registeredText: 'x' });
    assert.equal(row.grounding, 'ai', lang);
    assert.equal(row.answer_ja, MISS.ja);
  }
});
