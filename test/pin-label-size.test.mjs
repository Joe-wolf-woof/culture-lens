import assert from 'node:assert/strict';
import test from 'node:test';
import fs from 'node:fs';

// main.js は THREE とブラウザ API を読み込むので import しない。
// 出荷するソースからラベル寸法の純関数を取り出して検査する（コピーした実装を試すのではない）。
const mainSrc = fs.readFileSync(new URL('../main.js', import.meta.url), 'utf8');

function extractFunction(src, name) {
  const start = src.indexOf('function ' + name + '(');
  assert.notEqual(start, -1, name + ' が main.js に無い');
  const open = src.indexOf('{', start);
  let depth = 0;
  for (let i = open; i < src.length; i++) {
    if (src[i] === '{') depth++;
    else if (src[i] === '}') {
      depth--;
      if (depth === 0) return src.slice(start, i + 1);
    }
  }
  throw new Error('閉じ括弧が見つからない: ' + name);
}

const { pinLabelSpec, pinLabelBoxPx, pinLabelScreenSize } = new Function(
  ['pinLabelSpec', 'pinLabelBoxPx', 'pinLabelScreenSize'].map((n) => extractFunction(mainSrc, n)).join('\n')
  + '\nreturn { pinLabelSpec, pinLabelBoxPx, pinLabelScreenSize };'
)();

// main.js の stageFrustum と同じ：カメラ z=5、fov 50°、タグ面 z=0
const HALF_H = 5 * Math.tan((50 / 2) * Math.PI / 180);
const spec = pinLabelSpec();

// syncAnchorLayout と同じ引数の組み立て（写真がステージ全体を占め、字幕の帯は無い場合）
function onStage(stageW, stageH, lineWidths, nLabels = 2) {
  const box = pinLabelBoxPx(lineWidths);
  const edge = 8;
  return {
    box,
    size: pinLabelScreenSize({
      boardW: box.w,
      boardH: box.h,
      availW: stageW - edge * 2,
      availH: stageH - edge * 2,
      crowdH: nLabels > 1 ? nLabels * box.h + 12 * (nLabels - 1) : 0,
      stageH,
      halfH: HALF_H,
    }),
  };
}

const STAGES = [
  { name: '登録スポット表示 380×285（TENDN5 / EBTST7 / KAKGD3）', w: 380, h: 285 },
  { name: 'デモの木彫り熊 412×549', w: 412, h: 549 },
];
const LINES = [
  { name: '短い1行', widths: [40] },
  { name: '最大幅の1行', widths: [spec.textMax] },
  { name: '最大幅の2行', widths: [spec.textMax, spec.textMax] },
];

for (const st of STAGES) {
  for (const ln of LINES) {
    test(`${st.name}・${ln.name}: 文字は画面上 15 CSS px 以上`, () => {
      const { box, size } = onStage(st.w, st.h, ln.widths);
      assert.ok(size.fontPx >= 15, `fontPx=${size.fontPx}`);
      // 世界座標の板の高さを画面 px に戻しても同じ（ステージの縦横比に依らない）
      const backToPx = size.h / ((2 * HALF_H) / st.h);
      assert.ok(Math.abs(backToPx - box.h * size.scale) < 1e-9);
      // 板は写真の表示矩形（余白 8px）に収まる
      assert.ok(size.wPx <= st.w - 16 + 1e-9, `wPx=${size.wPx}`);
      assert.ok(size.hPx <= st.h - 16 + 1e-9);
    });
  }
}

test('文字の大きさは太字で 16px（テクスチャの基準）', () => {
  assert.equal(spec.fontPx, 16);
  assert.match(mainSrc, /const LABEL_FONT = 'bold ' \+ pinLabelSpec\(\)\.fontPx \+ 'px/);
});

test('ステージの大きさが違っても画面上の文字の大きさは同じ', () => {
  const a = onStage(380, 285, [120]).size;
  const b = onStage(412, 549, [120]).size;
  assert.equal(a.fontPx, b.fontPx);
  assert.equal(a.hPx, b.hPx);
});

test('板の余白は詰めてある（1行の板の高さは文字の2.2倍以下）', () => {
  const box = pinLabelBoxPx([100]);
  assert.ok(box.h <= spec.fontPx * 2.2, `h=${box.h}`);
  assert.equal(box.w, spec.padX + spec.badge + spec.badgeGap + 100 + spec.padR);
});

test('入りきらないときは縮めるが、文字は 14 CSS px を下回らない', () => {
  const box = pinLabelBoxPx([spec.textMax, spec.textMax]);
  const tight = pinLabelScreenSize({ boardW: box.w, boardH: box.h, availW: box.w * 0.92, availH: 400, stageH: 300, halfH: HALF_H });
  assert.ok(tight.fontPx < 16 && tight.fontPx >= 14, `fontPx=${tight.fontPx}`);
  const tiny = pinLabelScreenSize({ boardW: box.w, boardH: box.h, availW: 60, availH: 30, crowdH: 900, stageH: 100, halfH: HALF_H });
  assert.equal(tiny.fontPx, 14);
  const crowded = pinLabelScreenSize({ boardW: 100, boardH: 32, availW: 300, availH: 100, crowdH: 200, stageH: 200, halfH: HALF_H });
  assert.equal(crowded.fontPx, 14);
});

test('点・輪・番号の丸は画面 px で以前より大きい', () => {
  // 以前は世界座標の固定値（点 0.045・輪 0.085）。380×285 では点が約2.8px、輪が約5.2px だった。
  const wpp285 = (2 * HALF_H) / 285;
  assert.ok(spec.dotPx > 0.045 / wpp285 * 2);
  assert.ok(spec.haloPx > 0.085 / wpp285 * 2);
  assert.ok(spec.badge >= 22);
  assert.ok(spec.badgeFontPx >= 14);
});

test('renderer は devicePixelRatio（上限2）で描き、canvas の CSS の大きさは変えない', () => {
  const resize = extractFunction(mainSrc, 'resizeGL');
  assert.match(resize, /renderer\.setPixelRatio\(Math\.min\(window\.devicePixelRatio \|\| 1, 2\)\)/);
  assert.match(resize, /renderer\.setSize\([^)]*,\s*false\)/);
  assert.ok(resize.indexOf('renderer.setPixelRatio(') < resize.indexOf('renderer.setSize('));
});

test('板はほぼ不透明の暗い色、文字は白の太字', () => {
  const tex = extractFunction(mainSrc, 'makeLabelTexture');
  assert.match(tex, /rgba\(8,10,14,0\.92\)/);
  assert.match(tex, /g\.fillStyle = '#fff';\s*g\.font = LABEL_FONT;/);
});
