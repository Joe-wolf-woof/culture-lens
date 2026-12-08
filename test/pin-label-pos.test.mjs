import assert from 'node:assert/strict';
import test from 'node:test';
import fs from 'node:fs';
import { MOCK_RESULT } from '../engine/translate-engine.js';

/* タグの任意項目 label_pos（'above' | 'below' | 'left' | 'right'）でラベルの向きを指定する（2026-12-08 JOE）。
   main.js は THREE とブラウザ API を読み込むので import しない。出荷するソースから labelOffset と
   tagLabelPos を取り出し、DOM に依る subtitleClearY だけを「字幕の帯なし」に差し替えて検査する。 */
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
const positionsDecl = /const LABEL_POSITIONS = \[[^\]]*\];/.exec(mainSrc);
assert.ok(positionsDecl, 'LABEL_POSITIONS が main.js に無い');

const { labelOffset, tagLabelPos } = new Function(
  positionsDecl[0] + '\n'
  + 'function subtitleClearY(halfH) { return -halfH; }\n'
  + ['labelOffset', 'tagLabelPos'].map((n) => extractFunction(mainSrc, n)).join('\n')
  + '\nreturn { labelOffset, tagLabelPos };'
)();

// 写真がステージ全体を占める 412×549（デモの木彫り熊）。stageFrustum と同じ：カメラ z=5、fov 50°
const HALF_H = 5 * Math.tan((50 / 2) * Math.PI / 180);
const W = 412;
const H = 549;
const HALF_W = HALF_H * (W / H);
function placeAt(u, v, labelPos) {
  const place = {
    ax: (u - 0.5) * 2 * HALF_W,
    ay: (0.5 - v) * 2 * HALF_H,
    halfW: HALF_W, halfH: HALF_H,
    photoLeft: -HALF_W, photoRight: HALF_W, photoTop: HALF_H, photoBottom: -HALF_H,
    photoU: u, stageW: W, stageH: H,
  };
  if (labelPos !== undefined) place.labelPos = labelPos;
  return place;
}
const PX = (2 * HALF_H) / H;   // 画面 1px の世界座標
const HW = 30 * PX;            // 板の半分の幅（60px）
const HH = 13 * PX;            // 板の半分の高さ（26px）
const GAP = 16 * PX;           // 点とラベルの間（labelOffset の gap）
const near = (a, b) => Math.abs(a - b) < 1e-9;

test('label_pos が無いときは従来どおり：点の上、右寄りの点は左へ寄せる', () => {
  const mid = labelOffset(placeAt(0.4, 0.5), HW, HH);
  assert.ok(near(mid.labelX, 0));
  assert.ok(near(mid.labelDy, HH + GAP), 'labelDy=' + mid.labelDy);
  const right = labelOffset(placeAt(0.8, 0.5), HW, HH);
  assert.ok(near(right.labelX, -(HW + GAP)));
  assert.ok(near(right.labelDy, HH + GAP));
  // 'above' と、知らない値・null は既定（上）と同じ
  for (const p of ['above', 'top', null, '', 3]) {
    assert.deepEqual(labelOffset(placeAt(0.4, 0.5, p), HW, HH), mid, String(p));
    assert.deepEqual(labelOffset(placeAt(0.8, 0.5, p), HW, HH), right, String(p));
  }
});

test("label_pos 'below' はラベルを点の下に置く（間隔は上と同じ画面 px）", () => {
  const off = labelOffset(placeAt(0.4, 0.5, 'below'), HW, HH);
  assert.ok(near(off.labelX, 0));
  assert.ok(near(off.labelDy, -(HH + GAP)), 'labelDy=' + off.labelDy);
  // 右寄りの点は、上と同じく左へ寄せる
  const right = labelOffset(placeAt(0.8, 0.5, 'below'), HW, HH);
  assert.ok(near(right.labelX, -(HW + GAP)));
  assert.ok(right.labelDy < 0);
  // 下に入らない（写真の下端）ときは上へ回す
  const bottom = labelOffset(placeAt(0.4, 0.97, 'below'), HW, HH);
  assert.ok(bottom.labelDy > 0, 'labelDy=' + bottom.labelDy);
});

test("label_pos 'right' / 'left' は点の横、縦は点と同じ高さ。写真の外に出るなら反対側", () => {
  const r = labelOffset(placeAt(0.4, 0.5, 'right'), HW, HH);
  assert.ok(near(r.labelX, HW + GAP));
  assert.ok(near(r.labelDy, 0));
  const l = labelOffset(placeAt(0.4, 0.5, 'left'), HW, HH);
  assert.ok(near(l.labelX, -(HW + GAP)));
  assert.ok(near(l.labelDy, 0));
  assert.ok(labelOffset(placeAt(0.95, 0.5, 'right'), HW, HH).labelX < 0);
  assert.ok(labelOffset(placeAt(0.05, 0.5, 'left'), HW, HH).labelX > 0);
});

test('tagLabelPos はタグの label_pos を4つの値だけ通す', () => {
  for (const p of ['above', 'below', 'left', 'right']) assert.equal(tagLabelPos({ label_pos: p }), p);
  for (const t of [{}, { label_pos: 'top' }, { label_pos: 1 }, null, undefined, 'below']) assert.equal(tagLabelPos(t), null);
  // syncAnchorLayout はタグの label_pos を labelOffset に渡す
  const sync = extractFunction(mainSrc, 'syncAnchorLayout');
  assert.match(sync, /labelPos: tagLabelPos\(item\.tag\)/);
});

/* 熊の②観葉植物は 'right'。上だと③障子のラベルと同じ高さに並び、下だと熊の背にかかるため（ラベルは葉の高さで右へ）。 */
test("label_pos はデモの木彫り熊の②「観葉植物」だけ（'right'＝葉の右、熊より上）。登録スポットのパックには無い", () => {
  assert.deepEqual(MOCK_RESULT.tags.map((t) => t.label_pos), [undefined, 'right', undefined]);
  assert.equal(MOCK_RESULT.tags[1].title_ja, '観葉植物');
  // 'right' のラベルは点と同じ高さ。点は熊の頭（写真の y≈0.40）より上なので、ラベルは熊を隠さない
  assert.ok(MOCK_RESULT.tags[1].y < 0.35, String(MOCK_RESULT.tags[1].y));
  const dir = new URL('../packs/', import.meta.url);
  const files = fs.readdirSync(dir).filter((f) => f.endsWith('.json'));
  assert.ok(files.length > 0);
  for (const f of files) {
    assert.equal(fs.readFileSync(new URL(f, dir), 'utf8').includes('label_pos'), false, f);
  }
});
