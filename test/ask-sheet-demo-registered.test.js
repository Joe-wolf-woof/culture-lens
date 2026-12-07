/* ?demo=1&s=TENDN5 相当: デモ中に登録スポット（見本 id なし）の質問シートを開くと、
   チップは0件で、空状態に「見本の料理で質問を試せます。」と、見本の料理へ進むボタンが出る（ja/en/zh/ko）。
   見本があるデモ・デモなしでは、案内は出ずチップは従来どおり。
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
const NOTE = {
  ja: '見本の料理で質問を試せます。',
  en: 'You can try asking questions with the sample dishes.',
  zh: '可以用示例料理来试着提问。',
  ko: '예시 요리로 질문을 체험해 볼 수 있습니다.',
};
const TRY = { ja: '見本の料理で試す', en: 'Try with a sample dish', zh: '用示例料理试试', ko: '예시 요리로 해보기' };
const { pickDemoSample } = await import('../engine/translate-engine.js');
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
  click() { (this.listeners.click || []).forEach((fn) => fn({ target: this })); }
  focus() {}
  select() {}
  getBoundingClientRect() { return { top: 0, left: 0, width: 0, height: 0, bottom: 0, right: 0 }; }
  matches(sel) {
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

/* ---------- TENDN5 を、main.js と同じ経路（decideDisplay → contentToResult）で結果にする ----------
   opts.demo: デモか。opts.sample: 見本の id（あれば、見本の結果を表示中にする）。 */
function openSheetFor(lang, origin, opts = {}) {
  const demo = opts.demo !== false;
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
  let result = P.contentToResult(d.content, spot, pack.pack_version);
  assert.equal(result.source, 'registered');
  assert.equal(result.sample_id, undefined, 'TENDN5 has no sample id');
  if (opts.sample) {
    // main.js の runTranslate と同じ形（見本の結果に source: 'demo' と sample_id）
    const picked = pickDemoSample(opts.sample);
    assert.equal(picked.id, opts.sample);
    result = { ...picked.result, source: 'demo', sample_id: opts.sample };
  }
  // main.js の入力欄と翻訳ボタン（見本へ進む導線が使う）
  const transcript = new Node('textarea');
  transcript.id = 'transcript';
  const translate = new Node('button');
  translate.id = 'btn-translate';
  const translated = [];
  translate.addEventListener('click', () => translated.push(transcript.value));
  document.body.append(transcript, translate);
  ctx.CultureLensPage = {
    isDemo: () => demo,
    getLang: () => lang,
    getResult: () => result,
    getSpot: () => spot,
    hasKey: () => false,
    facilityId: () => pack.facility_id,
  };
  loadInto(ctx, 'ask-sheet.js');
  const opener = new Node('button');
  if (origin === 'hook') {
    // 「この問いを深掘りする」。opts.tag があれば、そのタグを選んだ状態（ensureHookButton のクリックと同じ値を渡す）
    const index = typeof opts.tag === 'number' ? opts.tag : -1;
    const title = index >= 0 ? result.tags[index].title : '';
    ctx.CultureLensAsk.openFrom('hook', opener, { question: result.curiosity_hook, pickedTitle: title, tagTitle: title, tagIndex: index });
  } else ctx.CultureLensAsk.openFrom('scene', opener);
  const sheet = document.getElementById('ask-sheet');
  const thread = document.getElementById('ask-thread');
  return { ctx, document, sheet, thread, result, transcript, translated };
}

function emptyBox(thread) {
  return thread.querySelector('.ask-empty');
}

test('demo + registered spot TENDN5 (no sample id): no chips; the empty state shows the sample-dish note and button (ja/en/zh/ko)', async () => {
  /* タグの入口（「このタグについて聞く」）は廃止。タグを選んで「この問いを深掘りする」を押すと、行き止まりにならず答えが返る */
  for (const lang of LANGS) {
    for (const tag of [0, 1]) {
      const { thread } = openSheetFor(lang, 'hook', { tag });
      await new Promise((r) => setTimeout(r, 0));
      const where = lang + ' hook tag' + tag;
      assert.equal(thread.querySelector('.ask-empty'), null, where);
      assert.equal(thread.querySelector('.ask-sample-note'), null, where);
      const body = thread.querySelector('.ask-answer-body');
      assert.ok(body && body.textContent && !Object.values(MISS).includes(body.textContent), where);
      assert.ok(thread.querySelectorAll('.ask-chip').length > 0, where + ' chips');
    }
  }
  LANGS.forEach((lang) => {
    ['scene'].forEach((origin) => {
      const { ctx, sheet, thread } = openSheetFor(lang, origin);
      const where = lang + ' ' + origin;
      assert.equal(sheet.hidden, false, where);
      // (a) チップは0件
      assert.equal(thread.querySelectorAll('.ask-chip').length, 0, where + ' chip count');
      const box = emptyBox(thread);
      assert.ok(box, where + ' empty state');
      // (b) 案内文（完全一致）
      const note = box.querySelector('.ask-sample-note');
      assert.ok(note, where + ' note');
      assert.equal(note.textContent, NOTE[lang], where);
      // (c) 導線のボタン。ラベルは各言語、行き先は SAMPLE_IDS の見本
      const btn = box.querySelector('#ask-try-sample');
      assert.ok(btn, where + ' button');
      assert.equal(btn.tagName, 'BUTTON');
      assert.equal(btn.textContent, TRY[lang], where);
      assert.equal(btn.dataset.action, 'sample');
      assert.ok(ctx.CultureLensAskEngine.SAMPLE_IDS.includes(btn.dataset.sample), where + ' ' + btn.dataset.sample);
      // (d) 「まだ質問はありません」だけの空画面ではない
      const title = box.querySelector('h3').textContent;
      assert.equal(title, ctx.CultureLensAskCopy.t(lang, 'empty_title'));
      assert.ok(box.textContent.length > title.length + NOTE[lang].length, where);
      assert.ok(box.textContent.includes(NOTE[lang]) && box.textContent.includes(TRY[lang]), where);
    });
  });
});

test('demo + registered spot TENDN5: the button goes to the existing demo entry (input + translate) and lands on a sample with prepared questions', () => {
  LANGS.forEach((lang) => {
    const { ctx, sheet, thread, transcript, translated } = openSheetFor(lang, 'scene');
    const btn = emptyBox(thread).querySelector('#ask-try-sample');
    thread.listeners.click.forEach((fn) => fn({ target: btn }));
    assert.equal(sheet.hidden, true, lang + ' sheet closes');
    assert.equal(translated.length, 1, lang + ' translate pressed once');
    const picked = pickDemoSample(transcript.value);
    assert.equal(picked.id, btn.dataset.sample, lang);
    assert.ok(ctx.CultureLensAskEngine.SAMPLE_IDS.includes(picked.id), lang);
    assert.ok(ctx.CultureLensAskEngine.demoEntryChips(picked.id, 'scene').length > 0, lang);
  });
});

test('demo with a sample shown (demoSubject in SAMPLE_IDS): no note or button, chips are the prepared ones as before', () => {
  LANGS.forEach((lang) => {
    ['bear', 'sushi'].forEach((id) => {
      const { ctx, thread } = openSheetFor(lang, 'scene', { sample: id });
      const box = emptyBox(thread);
      assert.equal(box.querySelector('.ask-sample-note'), null, lang + ' ' + id);
      assert.equal(box.querySelector('#ask-try-sample'), null, lang + ' ' + id);
      const got = thread.querySelectorAll('.ask-chip').map((c) => c.dataset.question);
      const pick = { ja: 'q_ja', en: 'q', zh: 'q_zh', ko: 'q_ko' }[lang];
      const expected = Array.from(ctx.CultureLensAskEngine.demoEntryChips(id, 'scene'), (c) => c[pick]);
      assert.ok(expected.length > 0, id);
      assert.deepEqual(got, expected, lang + ' ' + id);
    });
  });
});

test('no demo, registered spot TENDN5: no note or button, chips are the same as before (tag_q_* / suggest_*)', async () => {
  for (const lang of LANGS) {
    for (const origin of ['hook', 'scene']) {
      const { ctx, thread, result } = openSheetFor(lang, origin, { demo: false, tag: 0 });
      await new Promise((r) => setTimeout(r, 0));
      assert.equal(thread.querySelector('.ask-sample-note'), null, lang + ' ' + origin);
      assert.equal(thread.querySelector('#ask-try-sample'), null, lang + ' ' + origin);
      if (origin === 'hook') {
        /* タグを選んで「この問いを深掘りする」: tag_q_what を送り（キーが無いのでキーの案内になる）、how / why を次の候補に持つ */
        const got = ctx.CultureLensAsk.hookEntryFor({ demo: false, hookQuestion: result.curiosity_hook, tagIndex: 0, tagTitle: result.tags[0].title }, lang);
        const qs = [got.question].concat(got.follow.map((c) => (lang === 'en' ? c.q : c['q_' + lang])));
        assert.deepEqual(qs, ['tag_q_what', 'tag_q_how', 'tag_q_why'].map((k) => {
          const title = result.tags[0].title;
          return ctx.CultureLensAskCopy.t(lang, k).replace('{x}', lang === 'ko' ? '‘' + title + '’, 이것은' : title);
        }), lang);
        assert.ok(thread.querySelector('.ask-previous').textContent.endsWith(got.question), lang);
        continue;
      }
      const box = emptyBox(thread);
      const got = thread.querySelectorAll('.ask-chip').map((c) => c.dataset.question);
      const expected = Array.from(ctx.CultureLensAsk.seedChipsFor({ demo: false, origin: 'scene' }, lang), (s) => s.question);
      assert.ok(box, lang);
      assert.equal(got.length, 2, lang + ' ' + origin);
      assert.deepEqual(got, expected, lang + ' ' + origin);
    }
  }
});

test('demo + registered spot: a typed question gets the fixed demo reply, not marked as registered info', async () => {
  for (const lang of LANGS) {
    const row = await engine.askAboutScene({ question: '天丼の器は何焼きですか？', lang, depth: 1, demo: true, sampleId: '', registeredText: 'x' });
    assert.equal(row.grounding, 'ai', lang);
    assert.equal(row.answer_ja, MISS.ja);
  }
});
