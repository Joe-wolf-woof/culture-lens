// コントラスト（WCAG 2.x AA）を、css/style.css の :root（ライト）と :root[data-theme="dark"]（ダーク）の変数から計算する。
// 基準: 通常テキスト 4.5:1、大きい文字（18px 以上、または 14px 太字以上）と UI 部品の境界・アイコン 3:1。
// 計算した表を Markdown で書き出したいときは、環境変数 CONTRAST_REPORT に出力先のパスを渡す（リポジトリには入れない）。
import assert from 'node:assert/strict';
import test from 'node:test';
import fs from 'node:fs';

const css = fs.readFileSync(new URL('../css/style.css', import.meta.url), 'utf8');

function vars(selector) {
  const at = css.indexOf(selector + ' {');
  assert.ok(at >= 0, selector);
  const body = css.slice(at, css.indexOf('}', at)).replace(/\/\*[\s\S]*?\*\//g, '');
  const out = {};
  for (const m of body.matchAll(/(--[\w-]+)\s*:\s*([^;]+);/g)) out[m[1]] = m[2].trim();
  return out;
}
const LIGHT = vars(':root');
const DARK = { ...LIGHT, ...vars(':root[data-theme="dark"]') };

function parseColor(s) {
  s = s.trim();
  let m = s.match(/^#([0-9a-f]{3}|[0-9a-f]{6})$/i);
  if (m) {
    let h = m[1];
    if (h.length === 3) h = h.split('').map((c) => c + c).join('');
    return [0, 2, 4].map((i) => parseInt(h.slice(i, i + 2), 16)).concat(1);
  }
  m = s.match(/^rgba?\(\s*([\d.]+)\s*,\s*([\d.]+)\s*,\s*([\d.]+)\s*(?:,\s*([\d.]+)\s*)?\)$/);
  if (m) return [+m[1], +m[2], +m[3], m[4] === undefined ? 1 : +m[4]];
  throw new Error('色として読めない: ' + s);
}
// 'ink' → --c-ink、'#fff' はそのまま。半透明は base（既定は bg）に重ねてから測る
function color(theme, ref, base) {
  const raw = ref.startsWith('#') || ref.startsWith('rgb') ? ref : theme['--c-' + ref];
  assert.ok(raw, ref + ' が style.css に無い');
  const v = raw.startsWith('var(') ? theme[raw.slice(4, -1).trim()] : raw;
  const [r, g, b, a] = parseColor(v);
  if (a >= 1) return [r, g, b];
  const under = base || [255, 255, 255];
  return [r, g, b].map((c, i) => c * a + under[i] * (1 - a));
}
function lum([r, g, b]) {
  const f = (c) => { c /= 255; return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; };
  return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b);
}
function ratio(a, b) {
  const x = lum(a), y = lum(b);
  return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
}

const WHITE = [255, 255, 255];
// [組み合わせ, 文字・線, 面, 基準, 半透明の面の下（写真の最悪＝白）]
const PAIRS = [];
for (const fg of ['ink', 'ink-2', 'muted']) for (const bg of ['bg', 'card', 'sunken', 'ivory']) PAIRS.push([`${fg} on ${bg}`, fg, bg, 4.5]);
for (const bg of ['bg', 'card', 'sunken', 'ivory']) PAIRS.push([`gold-ink on ${bg}（金の見出し・ラベル）`, 'gold-ink', bg, 4.5]);
for (const bg of ['bg', 'card', 'ivory']) PAIRS.push([`blue-ink on ${bg}（青の文字・価格）`, 'blue-ink', bg, 4.5]);
for (const bg of ['bg', 'card', 'ivory', 'sv-bg', 'sv-surface']) PAIRS.push([`blue-ink on ${bg}（フォーカスの輪）`, 'blue-ink', bg, 3]);
for (const bg of ['bg', 'card', 'ivory']) PAIRS.push([`alert on ${bg}`, 'alert', bg, 4.5]);
for (const bg of ['bg', 'card', 'sv-surface']) PAIRS.push([`success on ${bg}（出典・確認済み 12px 太字）`, 'success', bg, 4.5]);
PAIRS.push(['allergen on allergen-bg', 'allergen', 'allergen-bg', 4.5]);
PAIRS.push(['preview-ink on preview-bg', 'preview-ink', 'preview-bg', 4.5]);
for (const fg of ['sv-ink', 'sv-ink-2', 'sv-muted']) for (const bg of ['sv-bg', 'sv-surface', 'sv-subtle']) PAIRS.push([`${fg} on ${bg}`, fg, bg, 4.5]);
PAIRS.push(['sv-gold-ink on sv-gold-tint（選択中の行）', 'sv-gold-ink', 'sv-gold-tint', 4.5]);
PAIRS.push(['sv-gold-ink on sv-surface', 'sv-gold-ink', 'sv-surface', 4.5]);
PAIRS.push(['ボタン: ink on ivory（通常ボタン）', 'ink', 'ivory', 4.5]);
PAIRS.push(['ボタン: #fff on blue（primary）', '#ffffff', 'blue', 4.5]);
PAIRS.push(['ボタン: #fff on green（accent）', '#ffffff', 'green', 4.5]);
PAIRS.push(['ボタン: muted on sunken（無効、参考）', 'muted', 'sunken', 4.5]);
PAIRS.push(['入力欄の枠: field-border on card', 'field-border', 'card', 3]);
PAIRS.push(['入力欄の枠: field-border on sunken', 'field-border', 'sunken', 3]);
PAIRS.push(['プレースホルダー: muted on sunken', 'muted', 'sunken', 4.5]);
PAIRS.push(['スイッチ: ink on bg（文字）', 'ink', 'bg', 4.5]);
PAIRS.push(['スイッチ: ink on sv-bg（スポット表示の文字）', 'ink', 'sv-bg', 4.5]);
PAIRS.push(['スイッチ: ink on bg（絵）', 'ink', 'bg', 3]);
PAIRS.push(['ピクト: pict-accent（gold-ink）on ivory', 'gold-ink', 'ivory', 3]);
PAIRS.push(['カメラ失敗カード: alert（絵）on card', 'alert', 'card', 3]);
PAIRS.push(['写真の上: sv-on-photo on sv-camera-overlay（写真が白の最悪）', 'sv-on-photo', 'sv-camera-overlay', 4.5, WHITE]);
PAIRS.push(['写真の上: #fff on sv-camera-overlay（浮遊ボタン、写真が白の最悪）', '#ffffff', 'sv-camera-overlay', 4.5, WHITE]);
PAIRS.push(['カメラ層: #fff on rgba(0,0,0,.65)（状態チップ等、映像が白の最悪）', '#ffffff', 'rgba(0,0,0,.65)', 4.5, WHITE]);

function rows() {
  return PAIRS.map(([name, fg, bg, min, under]) => {
    const l = ratio(color(LIGHT, fg), color(LIGHT, bg, under));
    const d = ratio(color(DARK, fg), color(DARK, bg, under));
    return { name, min, l, d, ok: l >= min && d >= min };
  });
}

test('主な組み合わせがライト・ダークの両方で WCAG AA を満たす', () => {
  const table = rows();
  const report = process.env.CONTRAST_REPORT;
  if (report) {
    const md = ['# CultureLens コントラスト表（css/style.css から計算）', '',
      `生成: test/theme-contrast.test.js。基準は通常テキスト 4.5:1、大きい文字と UI 部品・アイコン 3:1。半透明の面は、その下が白（最悪）として重ねて測る。`, '',
      '| 組み合わせ | ライト | ダーク | 基準 | 合否 |', '|---|---:|---:|---:|:---:|',
      ...table.map((r) => `| ${r.name} | ${r.l.toFixed(2)} | ${r.d.toFixed(2)} | ${r.min} | ${r.ok ? '合' : '**否**'} |`), ''];
    fs.writeFileSync(report, md.join('\n'));
  }
  const bad = table.filter((r) => !r.ok).map((r) => `${r.name}: light ${r.l.toFixed(2)} / dark ${r.d.toFixed(2)} < ${r.min}`);
  assert.deepEqual(bad, []);
});

test('計算そのものの確かめ（白と黒は 21:1、同じ色は 1:1）', () => {
  assert.equal(ratio([0, 0, 0], [255, 255, 255]).toFixed(1), '21.0');
  assert.equal(ratio([51, 48, 42], [51, 48, 42]), 1);
});
