// ライト／ダークの切り替え（2026-12-06）。
// テーマの決め方の正は index.html の head の最初のインラインスクリプト（window.CLTheme）。
// ここではそのスクリプトを index.html から取り出し、DOM をスタブにして vm で実行して確かめる。
// 決める順（上が強い）: ① その画面でスイッチを押した選択 → ② ?theme=dark|light（保存しない）
// → ③ localStorage の cl_theme（スイッチを押したときだけ保存）→ ④ 端末の prefers-color-scheme。
import assert from 'node:assert/strict';
import test from 'node:test';
import fs from 'node:fs';
import vm from 'node:vm';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const i18n = require('../i18n.js');
const boot = require('../ui-boot.js');
const toggleJs = require('../theme-toggle.js');

const root = new URL('../', import.meta.url);
const html = fs.readFileSync(new URL('index.html', root), 'utf8');

function themeScript() {
  const marker = "var KEY = 'cl_theme';";
  const at = html.indexOf(marker);
  assert.ok(at > 0, 'テーマのインラインスクリプトがある');
  const start = html.lastIndexOf('<script>', at) + '<script>'.length;
  const end = html.indexOf('</script>', at);
  return { start, code: html.slice(start, end) };
}

// opts: search, saved, deviceDark, storage: 'ok' | 'throw-methods' | 'throw-access'
function makeEnv(opts = {}) {
  const attrs = {};
  const rootEl = {
    setAttribute(k, v) { attrs[k] = String(v); },
    getAttribute(k) { return k in attrs ? attrs[k] : null; },
  };
  const meta = { attrs: { content: '#faf5ec' }, setAttribute(k, v) { this.attrs[k] = String(v); } };
  const store = new Map();
  if (opts.saved !== undefined) store.set('cl_theme', opts.saved);
  const writes = [];
  const okStorage = {
    getItem: (k) => (store.has(k) ? store.get(k) : null),
    setItem: (k, v) => { writes.push([k, String(v)]); store.set(k, String(v)); },
  };
  const throwing = {
    getItem() { throw new Error('SecurityError'); },
    setItem() { throw new Error('QuotaExceededError'); },
  };
  const handlers = [];
  const mq = { matches: !!opts.deviceDark, addEventListener: (type, fn) => { if (type === 'change') handlers.push(fn); } };
  const win = {
    document: {
      documentElement: rootEl,
      querySelector: (s) => (s === 'meta[name="theme-color"]' ? meta : null),
    },
    location: { search: opts.search || '' },
    matchMedia: () => mq,
  };
  if (opts.storage === 'throw-access') {
    Object.defineProperty(win, 'localStorage', { get() { throw new Error('SecurityError'); } });
  } else {
    win.localStorage = opts.storage === 'throw-methods' ? throwing : okStorage;
  }
  vm.runInNewContext(themeScript().code, { window: win, URLSearchParams });
  return {
    win,
    theme: () => attrs['data-theme'],
    meta: () => meta.attrs.content,
    store,
    writes,
    deviceChange(dark) { mq.matches = dark; handlers.forEach((fn) => fn({ matches: dark })); },
  };
}

test('(a) 保存が無いときは端末の設定に従う', () => {
  assert.equal(makeEnv({ deviceDark: true }).theme(), 'dark');
  assert.equal(makeEnv({ deviceDark: false }).theme(), 'light');
  assert.equal(makeEnv({ deviceDark: true }).meta(), '#1d1a16');
  assert.equal(makeEnv({ deviceDark: false }).meta(), '#faf5ec');
});

test('(b) 保存した選択は端末の設定に勝つ', () => {
  assert.equal(makeEnv({ saved: 'dark', deviceDark: false }).theme(), 'dark');
  assert.equal(makeEnv({ saved: 'light', deviceDark: true }).theme(), 'light');
});

test('(c) ?theme= は保存に勝ち、保存はされない', () => {
  const env = makeEnv({ search: '?theme=light', saved: 'dark', deviceDark: true });
  assert.equal(env.theme(), 'light');
  assert.equal(env.writes.length, 0);
  assert.equal(env.store.get('cl_theme'), 'dark');
  assert.equal(makeEnv({ search: '?lang=en&theme=dark', saved: 'light' }).theme(), 'dark');
  // URL 指定中にスイッチを押したら、その画面では押した方が勝ち、保存もする
  env.win.CLTheme.set('dark');
  assert.equal(env.theme(), 'dark');
  assert.equal(env.store.get('cl_theme'), 'dark');
});

test('優先順の純関数 resolve: 押した選択 → URL → 保存 → 端末', () => {
  const { resolve } = makeEnv().win.CLTheme;
  assert.equal(resolve({ chosen: 'light', url: 'dark', saved: 'dark', deviceDark: true }), 'light');
  assert.equal(resolve({ url: 'dark', saved: 'light', deviceDark: false }), 'dark');
  assert.equal(resolve({ saved: 'dark', deviceDark: false }), 'dark');
  assert.equal(resolve({ deviceDark: true }), 'dark');
  assert.equal(resolve({}), 'light');
});

test('(d) 不正な保存値・URL 値は無視する', () => {
  assert.equal(makeEnv({ saved: 'blue', deviceDark: true }).theme(), 'dark');
  assert.equal(makeEnv({ saved: 'DARK', deviceDark: false }).theme(), 'light');
  assert.equal(makeEnv({ saved: '', deviceDark: false }).theme(), 'light');
  assert.equal(makeEnv({ search: '?theme=blue', saved: 'dark' }).theme(), 'dark');
  const env = makeEnv({ deviceDark: false });
  env.win.CLTheme.set('blue');
  assert.equal(env.theme(), 'light');
  assert.equal(env.writes.length, 0);
});

test('(e) set() は localStorage に書き、data-theme と theme-color を更新する', () => {
  const env = makeEnv({ deviceDark: false });
  const seen = [];
  env.win.CLTheme.onChange((t) => seen.push(t));
  assert.equal(env.win.CLTheme.set('dark'), 'dark');
  assert.deepEqual(env.writes, [['cl_theme', 'dark']]);
  assert.equal(env.theme(), 'dark');
  assert.equal(env.meta(), '#1d1a16');
  assert.equal(env.win.CLTheme.toggle(), 'light');
  assert.equal(env.store.get('cl_theme'), 'light');
  assert.equal(env.meta(), '#faf5ec');
  assert.deepEqual(seen, ['dark', 'light']);
});

test('(f) localStorage が例外を投げても止まらず、その画面の間は切り替わる', () => {
  for (const storage of ['throw-methods', 'throw-access']) {
    let env;
    assert.doesNotThrow(() => { env = makeEnv({ storage, deviceDark: true }); }, storage);
    assert.equal(env.theme(), 'dark', storage);
    assert.doesNotThrow(() => env.win.CLTheme.set('light'), storage);
    assert.equal(env.theme(), 'light', storage);
    assert.doesNotThrow(() => env.win.CLTheme.toggle(), storage);
    assert.equal(env.theme(), 'dark', storage);
  }
});

test('(g) 保存が無い間だけ、端末設定の変化に追従する', () => {
  const env = makeEnv({ deviceDark: false });
  env.deviceChange(true);
  assert.equal(env.theme(), 'dark');
  env.deviceChange(false);
  assert.equal(env.theme(), 'light');
  env.win.CLTheme.set('dark');
  env.deviceChange(false);
  assert.equal(env.theme(), 'dark');

  const saved = makeEnv({ saved: 'light', deviceDark: false });
  saved.deviceChange(true);
  assert.equal(saved.theme(), 'light');

  const url = makeEnv({ search: '?theme=light', deviceDark: false });
  url.deviceChange(true);
  assert.equal(url.theme(), 'light');
});

function fakeButtonDoc(env, lang) {
  const els = {};
  const mk = (id) => {
    const a = {};
    const listeners = {};
    els[id] = {
      textContent: '',
      setAttribute(k, v) { a[k] = String(v); },
      getAttribute(k) { return k in a ? a[k] : null; },
      addEventListener(type, fn) { (listeners[type] = listeners[type] || []).push(fn); },
      click() { (listeners.click || []).forEach((fn) => fn()); },
    };
  };
  ['btn-theme', 'theme-label-to-dark', 'theme-label-to-light'].forEach(mk);
  const rootEl = env.win.document.documentElement;
  rootEl.setAttribute('lang', lang);
  env.win.document.getElementById = (id) => els[id] || null;
  env.win.CultureLensI18n = i18n;
  let observer = null;
  env.win.MutationObserver = function (cb) { this.observe = () => { observer = cb; }; };
  return { els, rootEl, fireLangChange: () => observer && observer([]) };
}

test('(h) スイッチを押すと aria-pressed と aria-label が変わる（言語の切り替えにも追従）', () => {
  const env = makeEnv({ deviceDark: false });
  const { els, rootEl, fireLangChange } = fakeButtonDoc(env, 'ja');
  toggleJs.init(env.win);
  const btn = els['btn-theme'];
  assert.equal(btn.getAttribute('aria-pressed'), 'false');
  assert.equal(btn.getAttribute('aria-label'), i18n.t('ja', 'theme_aria_light'));
  assert.equal(els['theme-label-to-dark'].textContent, i18n.t('ja', 'theme_to_dark'));
  btn.click();
  assert.equal(env.theme(), 'dark');
  assert.equal(btn.getAttribute('aria-pressed'), 'true');
  assert.equal(btn.getAttribute('aria-label'), i18n.t('ja', 'theme_aria_dark'));
  assert.equal(env.store.get('cl_theme'), 'dark');
  // main.js が <html lang> を zh-Hans に変えたら、その場で中国語になる
  rootEl.setAttribute('lang', 'zh-Hans');
  fireLangChange();
  assert.equal(btn.getAttribute('aria-label'), i18n.t('zh', 'theme_aria_dark'));
  assert.equal(els['theme-label-to-light'].textContent, '浅色');
  btn.click();
  assert.equal(btn.getAttribute('aria-pressed'), 'false');
  assert.equal(btn.getAttribute('aria-label'), '当前为浅色。切换为深色');
});

test('(i) 4言語×2状態の文言は空でなく、互いに異なる', () => {
  const keys = ['theme_to_dark', 'theme_to_light', 'theme_aria_light', 'theme_aria_dark'];
  const all = [];
  for (const lang of ['ja', 'en', 'zh', 'ko']) {
    for (const key of keys) {
      const text = i18n.STRINGS[key][lang];
      assert.equal(typeof text, 'string', key + ' ' + lang);
      assert.ok(text.trim().length > 0, key + ' ' + lang);
      all.push(text);
    }
    assert.notEqual(i18n.STRINGS.theme_to_dark[lang], i18n.STRINGS.theme_to_light[lang]);
    assert.notEqual(i18n.STRINGS.theme_aria_light[lang], i18n.STRINGS.theme_aria_dark[lang]);
  }
  assert.equal(new Set(all).size, all.length);
  // 最初の描画用（ui-boot）のラベルは i18n.js と同じ値
  for (const key of ['theme_to_dark', 'theme_to_light']) {
    for (const lang of ['ja', 'en', 'zh', 'ko']) assert.equal(boot.STRINGS[key][lang], i18n.STRINGS[key][lang], key + ' ' + lang);
  }
  // HTML の初期文言は日本語（ja の最初の描画で出る）
  assert.ok(html.includes('<span id="theme-label-to-dark">' + i18n.STRINGS.theme_to_dark.ja + '</span>'));
  assert.ok(html.includes('<span id="theme-label-to-light">' + i18n.STRINGS.theme_to_light.ja + '</span>'));
});

test('(j) テーマを決めるインラインスクリプトは、最初の stylesheet と script src より前にある', () => {
  const { start } = themeScript();
  const head = html.indexOf('</head>');
  assert.ok(start < head);
  assert.ok(start < html.indexOf('<link rel="stylesheet"'));
  assert.ok(start < html.indexOf('<script src'));
  assert.equal(html.indexOf('<script'), start - '<script>'.length, '先頭の script である');
  // スイッチの配線は ?v 付き・defer で読む
  assert.match(html, /<script src="\.\/theme-toggle\.js\?v=\d{8}-\d+" defer><\/script>/);
  // スイッチはヘッダーの中の type="button"
  const header = html.slice(html.indexOf('<header class="topbar">'), html.indexOf('</header>'));
  assert.match(header, /<button type="button" id="btn-theme"[^>]*aria-pressed="false"/);
  assert.ok(html.includes('<symbol id="p-moon"') && html.includes('<symbol id="p-sun"'));
});

test('(k) 既存の不変条件: title、CNAME、workers/ なし、後読みなし', () => {
  assert.ok(html.includes('<title>拡張翻訳 - CultureLens</title>'));
  const cname = fs.readFileSync(new URL('CNAME', root));
  assert.equal(cname.length, 14);
  assert.equal(cname.toString('utf8'), 'culturelens.jp');
  assert.equal(fs.existsSync(new URL('workers', root)), false);
  const files = [];
  (function walk(dir) {
    for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
      if (ent.name === '.git' || ent.name === 'node_modules') continue;
      const p = new URL(ent.name + (ent.isDirectory() ? '/' : ''), dir);
      if (ent.isDirectory()) walk(p);
      else if (/\.(m?js|html)$/.test(ent.name) && !p.pathname.includes('/test/')) files.push(p);
    }
  })(root);
  assert.ok(files.length > 5);
  const lookbehind = new RegExp('\\(\\?<[=!]');
  for (const f of files) assert.equal(lookbehind.test(fs.readFileSync(f, 'utf8')), false, f.pathname);
});
