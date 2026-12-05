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
