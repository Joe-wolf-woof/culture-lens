import assert from 'node:assert/strict';
import test from 'node:test';
import fs from 'node:fs';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const boot = require('../ui-boot.js');

test('device language is used only when nothing was chosen', () => {
  assert.equal(boot.resolveUiLang({ href: 'https://culturelens.jp/', languages: ['ja-JP'] }), 'ja');
  assert.equal(boot.resolveUiLang({ href: 'https://culturelens.jp/', languages: ['en-US'] }), 'en');
  assert.equal(boot.resolveUiLang({ href: 'https://culturelens.jp/', languages: ['zh-TW'] }), 'zh');
  assert.equal(boot.resolveUiLang({ href: 'https://culturelens.jp/', languages: ['ko-KR'] }), 'ko');
  assert.equal(boot.resolveUiLang({ href: 'https://culturelens.jp/', languages: ['fr-FR'] }), 'en');
  assert.equal(boot.resolveUiLang({ href: 'https://culturelens.jp/', languages: ['fr', 'ja'] }), 'ja');
  assert.equal(boot.resolveUiLang({ href: 'https://culturelens.jp/?lang=en', languages: ['ja-JP'] }), 'en');
  assert.equal(boot.resolveUiLang({
    href: 'https://culturelens.jp/',
    localLang: 'ko',
    languages: ['ja-JP'],
  }), 'ko');
  assert.equal(boot.resolveUiLang({ href: 'https://culturelens.jp/', languages: [] }), 'en');
});

test('a saved session language wins over localStorage when the URL has no facility params', () => {
  const sessionRaw = JSON.stringify({ v: 1, lang: 'ko' });
  assert.equal(boot.resolveUiLang({
    href: 'https://culturelens.jp/',
    localLang: 'en',
    sessionRaw,
  }), 'ko');
  assert.equal(boot.resolveUiLang({
    href: 'https://culturelens.jp/?f=yakumo',
    localLang: 'en',
    sessionRaw,
  }), 'en');
});

test('separators are fullwidth only in Japanese', () => {
  assert.equal(boot.inputSeparator('ja'), '／');
  assert.equal(boot.inputSeparator('en'), ' / ');
  assert.equal(boot.inputSeparator('zh'), ' · ');
  assert.equal(boot.inputSeparator('ko'), ' · ');
  for (const lang of ['en', 'zh', 'ko']) {
    assert.equal(boot.inputSeparator(lang).includes('／'), false);
  }
});

test('the page inlines the boot script so the first paint does not wait for a fetch', () => {
  const html = fs.readFileSync(new URL('../index.html', import.meta.url), 'utf8');
  const src = fs.readFileSync(new URL('../ui-boot.js', import.meta.url), 'utf8');
  const iife = src.slice(src.indexOf('(function'));
  assert.equal(html.includes(iife), true);
  assert.equal(html.includes('data-i18n-ready'), true);
  assert.equal(html.includes('<b id="lang-short">あ</b>'), true);
  assert.equal(html.includes('class="input-sep">／</span>'), true);
  assert.equal(html.includes('boot.applyEarlyChrome(document, boot.currentUiLang())'), true);
  assert.equal(html.includes("localStorage.setItem('etw_result_lang'"), false);
  for (const lang of ['en', 'zh', 'ko', 'ja']) {
    assert.equal(typeof boot.STRINGS.settings_open[lang], 'string');
    assert.equal(typeof boot.STRINGS.input_show[lang], 'string');
  }
});

test('overlapping pin labels are separated by at least the requested gap', () => {
  const gap = 0.1;
  const items = [
    { cx: -0.56, cy: 0.2, hw: 0.63, hh: 0.15 },
    { cx: 0.16, cy: 0.2, hw: 0.63, hh: 0.15 },
  ];
  const bounds = { minX: -1.6, maxX: 1.6, minY: -1.5, maxY: 1.8 };
  const next = boot.separateLabelCenters(items, gap, bounds);
  const dx = Math.abs(next[0].cx - next[1].cx);
  const dy = Math.abs(next[0].cy - next[1].cy);
  const clearX = dx >= next[0].hw + next[1].hw + gap - 1e-6;
  const clearY = dy >= next[0].hh + next[1].hh + gap - 1e-6;
  assert.equal(clearX || clearY, true);
  assert.ok(next.every((it) => it.cy <= bounds.maxY && it.cy >= bounds.minY));
});

test('labels that already have a gap stay put', () => {
  const items = [
    { cx: -1.2, cy: 0.8, hw: 0.3, hh: 0.1 },
    { cx: 1.2, cy: -0.8, hw: 0.3, hh: 0.1 },
  ];
  const next = boot.separateLabelCenters(items, 0.1, { minX: -2, maxX: 2, minY: -2, maxY: 2 });
  assert.deepEqual(next, items);
});

const facility = require('../facility-context.js');
const i18n = require('../i18n.js');
const html = fs.readFileSync(new URL('../index.html', import.meta.url), 'utf8');
const memoryStore = (init) => ({
  data: { ...init },
  getItem(k) { return Object.prototype.hasOwnProperty.call(this.data, k) ? this.data[k] : null; },
  setItem(k, v) { this.data[k] = String(v); },
});

test('the keyless notice texts in the boot script match i18n.js', () => {
  for (const key of ['keyless_notice_plain', 'keyless_notice_facility', 'try_demo']) {
    for (const lang of ['en', 'zh', 'ko', 'ja']) {
      assert.equal(boot.STRINGS[key][lang], i18n.STRINGS[key][lang], key + ' ' + lang);
    }
  }
  const engine = fs.readFileSync(new URL('../engine/translate-engine.js', import.meta.url), 'utf8');
  assert.equal(engine.includes("const KEY_STORAGE = '" + boot.API_KEY_STORAGE + "';"), true);
});

test('the boot predicts the keyless notice the same way main.js shows it at start', () => {
  const plain = 'keyless_notice_plain';
  const fac = 'keyless_notice_facility';
  const normal = [
    'https://culturelens.jp/',
    'https://culturelens.jp/?lang=en',
    'https://culturelens.jp/?theme=dark',
    'https://culturelens.jp/?ctx=poster',
    'https://culturelens.jp/?preview=1',
  ];
  for (const href of normal) {
    assert.equal(boot.keylessNoticeKey({ href }), plain, href);
    assert.equal(boot.keylessNoticeKey({ href, hasApiKey: true }), null, href);
  }
  assert.equal(boot.keylessNoticeKey({ href: 'https://culturelens.jp/?demo=1' }), null);
  assert.equal(boot.keylessNoticeKey({ href: 'https://culturelens.jp/?demo=true&lang=ko' }), null);
  assert.equal(boot.keylessNoticeKey({ href: 'https://culturelens.jp/?demo=0' }), plain);
  assert.equal(boot.keylessNoticeKey({ href: 'https://culturelens.jp/', demoChecked: true }), null);
  const facilityLinks = [
    'https://culturelens.jp/?f=yakumo',
    'https://culturelens.jp/?s=a1',
    'https://culturelens.jp/?t=walk',
    'https://culturelens.jp/f/yakumo',
    'https://culturelens.jp/base/s/A1',
    'https://culturelens.jp/t/walk?lang=en',
  ];
  for (const href of facilityLinks) assert.equal(boot.keylessNoticeKey({ href }), fac, href);
  // 不正な施設IDは facility-context.js と同じく「開いていない」
  assert.equal(boot.keylessNoticeKey({ href: 'https://culturelens.jp/?f=-bad' }), plain);
  // URL に文脈が無いときだけ、セッションの施設文脈を使う
  const sessionRaw = JSON.stringify({ v: 1, source: 'facility', facilityId: 'yakumo', lang: null });
  assert.equal(boot.keylessNoticeKey({ href: 'https://culturelens.jp/', sessionRaw }), fac);
  assert.equal(boot.keylessNoticeKey({ href: 'https://culturelens.jp/?theme=dark', sessionRaw }), fac);
  assert.equal(boot.keylessNoticeKey({ href: 'https://culturelens.jp/?lang=en', sessionRaw }), plain);
  const linkOnly = JSON.stringify({ v: 1, source: 'link', lang: 'en' });
  assert.equal(boot.keylessNoticeKey({ href: 'https://culturelens.jp/', sessionRaw: linkOnly }), plain);
  // facility-context.js の判定と一致する
  const samples = [
    'https://culturelens.jp/?f=yakumo',
    'https://culturelens.jp/?ctx=x',
    'https://culturelens.jp/s/a-1',
    'https://culturelens.jp/?s=A1&lang=zh',
    'https://culturelens.jp/?f=',
    'https://culturelens.jp/f/%E5%85%AB',
  ];
  for (const href of samples) {
    const ctx = facility.parseFacilityContext(href);
    const open = !!(ctx && ['facility', 'spot', 'tour'].includes(ctx.source));
    assert.equal(boot.facilityOpenFrom(href, null), open, href);
  }
});

function fakeDoc() {
  const els = {};
  const make = (id, hidden) => {
    const classes = new Set(hidden ? ['hidden'] : []);
    els[id] = {
      textContent: '',
      lang: '',
      checked: false,
      classList: { add: (c) => classes.add(c), remove: (c) => classes.delete(c), contains: (c) => classes.has(c) },
    };
  };
  make('keyless-notice', true);
  make('keyless-notice-text');
  make('btn-try-demo');
  return { els, getElementById: (id) => els[id] || null };
}

test('the early notice has the same text and lang that main.js would set', () => {
  const saved = {
    localStorage: globalThis.localStorage,
    sessionStorage: globalThis.sessionStorage,
    location: globalThis.location,
  };
  try {
    globalThis.sessionStorage = memoryStore({});
    globalThis.location = { href: 'https://culturelens.jp/?lang=zh' };
    globalThis.localStorage = memoryStore({});
    let doc = fakeDoc();
    boot.applyKeylessNotice(doc, 'zh');
    assert.equal(doc.els['keyless-notice'].classList.contains('hidden'), false);
    assert.equal(doc.els['keyless-notice-text'].textContent, i18n.t('zh', 'keyless_notice_plain'));
    assert.equal(doc.els['keyless-notice-text'].lang, 'zh-Hans');
    assert.equal(doc.els['btn-try-demo'].textContent, i18n.t('zh', 'try_demo'));
    assert.equal(doc.els['btn-try-demo'].lang, 'zh-Hans');
    globalThis.localStorage = memoryStore({ etw_gemini_api_key: 'AIzaX' });
    doc = fakeDoc();
    boot.applyKeylessNotice(doc, 'zh');
    assert.equal(doc.els['keyless-notice'].classList.contains('hidden'), true);
  } finally {
    Object.assign(globalThis, saved);
  }
});

test('the hide rule is inline in the head, before style.css, and Japanese is never hidden', () => {
  const rule = 'html:not([data-i18n-ready]) .i18n-boot { visibility: hidden; }';
  const styleAt = html.indexOf('<style>' + rule + '</style>');
  const bootAt = html.indexOf('(function (global) {');
  assert.ok(styleAt > 0 && styleAt < html.indexOf('</head>'));
  assert.ok(styleAt < html.indexOf('css/style.css'));
  assert.ok(styleAt < bootAt);
  const css = fs.readFileSync(new URL('../css/style.css', import.meta.url), 'utf8');
  assert.equal(css.includes(rule), false);
  assert.equal(html.includes("if (lang === 'ja') document.documentElement.setAttribute('data-i18n-ready', '1');"), true);
  // 保険は boot とは別のスクリプトで、boot より前にある（boot が例外で止まっても動く）
  const fallbackAt = html.indexOf("root.setAttribute('data-i18n-ready', 'fallback')");
  assert.ok(fallbackAt > styleAt && fallbackAt < bootAt);
  assert.ok(html.lastIndexOf('</script>', bootAt) > fallbackAt);
  // 案内は、下の操作より前で文言付きにする
  const noticeCall = html.indexOf('boot.applyKeylessNotice(document, boot.currentUiLang())');
  assert.ok(noticeCall > html.indexOf('id="keyless-notice"'));
  assert.ok(noticeCall < html.indexOf('<section class="panel controls'));
});

test('a language chosen from the menu wins on the next visit without ?lang=', () => {
  for (const entry of ['https://culturelens.jp/?f=yakumo&lang=en', 'https://culturelens.jp/?lang=en']) {
    const s = memoryStore({});
    facility.init({ location: { href: entry }, sessionStorage: s });
    const before = JSON.parse(s.getItem(facility.STORAGE_KEY));
    // メニューで ko を選ぶ（main.js の rememberLangChoice と同じ: localStorage ＋ セッション）
    const localLang = 'ko';
    facility.rememberLang(s, 'ko');
    const after = JSON.parse(s.getItem(facility.STORAGE_KEY));
    assert.equal(after.lang, 'ko');
    assert.deepEqual({ ...after, lang: before.lang }, before); // 施設の文脈は壊さない
    const sessionRaw = s.getItem(facility.STORAGE_KEY);
    const languages = ['ja-JP'];
    assert.equal(boot.resolveUiLang({ href: 'https://culturelens.jp/', localLang, sessionRaw, languages }), 'ko');
    // ?lang= が付いた訪問では ?lang= が最優先
    assert.equal(boot.resolveUiLang({ href: 'https://culturelens.jp/?lang=en', localLang, sessionRaw, languages }), 'en');
  }
  // セッションに lang が無ければ書き換えない
  const empty = memoryStore({});
  assert.equal(facility.rememberLang(empty, 'ko'), null);
  assert.deepEqual(empty.data, {});
  facility.init({ location: { href: 'https://culturelens.jp/?f=yakumo' }, sessionStorage: empty });
  facility.rememberLang(empty, 'ko');
  assert.equal(JSON.parse(empty.getItem(facility.STORAGE_KEY)).lang, null);
});

test('resolveUiLang keeps the order ?lang= → session → saved → device → en', () => {
  const sessionRaw = JSON.stringify({ v: 1, source: 'link', lang: 'zh' });
  const r = (o) => boot.resolveUiLang({ href: 'https://culturelens.jp/', languages: ['ja-JP'], ...o });
  assert.equal(r({ href: 'https://culturelens.jp/?lang=ko', sessionRaw, localLang: 'en' }), 'ko');
  assert.equal(r({ sessionRaw, localLang: 'en' }), 'zh');
  assert.equal(r({ localLang: 'en' }), 'en');
  assert.equal(r({}), 'ja');
  assert.equal(r({ languages: ['fr'] }), 'en');
});

test('main.js saves every menu choice and starts from the boot resolution', () => {
  const main = fs.readFileSync(new URL('../main.js', import.meta.url), 'utf8');
  assert.equal(main.includes('if (!sessionLang) localStorage.setItem'), false);
  assert.equal(main.includes("localStorage.setItem('etw_result_lang', lang)"), true);
  assert.equal(main.includes('window.CultureLensUiBoot.currentUiLang()'), true);
  // localStorage への言語の保存は rememberLangChoice の1か所だけ（自動判定は保存しない）
  assert.equal(main.split("localStorage.setItem('etw_result_lang'").length - 1, 1);
});
