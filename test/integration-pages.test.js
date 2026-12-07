import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');

test('main.js と ask-sheet.js は translate-engine.js を同じ URL で読む（モジュールを2重にしない）', () => {
  const pick = (src) => [...src.matchAll(/['"](\.\/engine\/translate-engine\.js[^'"]*)['"]/g)].map((m) => m[1]);
  const fromMain = pick(read('main.js'));
  const fromAsk = pick(read('ask-sheet.js'));
  assert.ok(fromMain.length > 0 && fromAsk.length > 0);
  assert.deepEqual([...new Set([...fromMain, ...fromAsk])], [fromMain[0]]);
});

test('index.html: 初回描画の言語決定と質問シートが両方ある', () => {
  const html = read('index.html');
  assert.doesNotMatch(html, /^(<<<<<<<|=======|>>>>>>>)/m);
  assert.match(html, /html:not\(\[data-i18n-ready\]\) \.i18n-boot \{ visibility: hidden; \}/);
  assert.match(html, /CultureLensUiBoot/);
  assert.match(html, /<title>拡張翻訳 - CultureLens<\/title>/);
  for (const src of ['./ai-config.js', './ai-transport.js', './ask-copy.js', './engine/ask-engine.js', './ask-sheet.js']) {
    assert.ok(html.includes(`<script src="${src}?v=`), src);
  }
  assert.equal((html.match(/<script type="module" src="\.\/main\.js\?v=/g) || []).length, 1);
});

test('ask-sheet.js は main.js 未読込時も ui-boot の言語決定に従う', () => {
  const src = read('ask-sheet.js');
  assert.match(src, /CultureLensUiBoot/);
  assert.match(src, /currentUiLang\(\)/);
});
