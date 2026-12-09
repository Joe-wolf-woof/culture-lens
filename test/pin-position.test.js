import assert from 'node:assert/strict';
import test from 'node:test';
import fs from 'node:fs';

// main.js は THREE とブラウザ API を読み込むので import しない。
// 出荷するソースから関数を取り出して検査する（コピーした実装を試すのではない）。
const read = (rel) => fs.readFileSync(new URL('../' + rel, import.meta.url), 'utf8');
const mainSrc = read('main.js');

// `function name(` から対応する閉じ括弧までを返す（対象の関数は文字列中に括弧を持たない）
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

const tagPinPosition = new Function(extractFunction(mainSrc, 'tagPinPosition') + '\nreturn tagPinPosition;')();
// 修正前の placeTags の計算（回帰の説明用）
const legacyPosition = (tag) => ({
  u: Math.min(1, Math.max(0, Number(tag.x) || 0)),
  v: Math.min(1, Math.max(0, Number(tag.y) || 0)),
});

test('位置の無いタグはピンにしない（null）', () => {
  const cases = [
    {},
    { title: '天丼' },
    { x: undefined, y: undefined },
    { x: null, y: null },
    { x: 0.5 },
    { y: 0.5 },
    { x: 0.5, y: null },
    { x: undefined, y: 0.5 },
    { x: '0.5', y: '0.5' },
    { x: 'abc', y: 0.5 },
    { x: '', y: '' },
    { x: NaN, y: 0.5 },
    { x: 0.5, y: NaN },
    { x: Infinity, y: 0.5 },
    { x: 0.5, y: -Infinity },
    { x: [0.5], y: [0.5] },
    { x: true, y: false },
  ];
  for (const tag of cases) assert.equal(tagPinPosition(tag), null, JSON.stringify(tag) + ' / x=' + String(tag.x) + ' y=' + String(tag.y));
  assert.equal(tagPinPosition(null), null);
  assert.equal(tagPinPosition(undefined), null);
  assert.equal(tagPinPosition('天丼'), null);
});

test('有限の x/y はそのまま u/v になり、0–1 の外はクランプされる', () => {
  assert.deepEqual(tagPinPosition({ x: 0.52, y: 0.48 }), { u: 0.52, v: 0.48 });
  assert.deepEqual(tagPinPosition({ x: 0.50, y: 0.70 }), { u: 0.5, v: 0.7 });
  // 明示的な 0,0 は「位置なし」ではない
  assert.deepEqual(tagPinPosition({ x: 0, y: 0 }), { u: 0, v: 0 });
  assert.deepEqual(tagPinPosition({ x: 1, y: 1 }), { u: 1, v: 1 });
  assert.deepEqual(tagPinPosition({ x: -0.2, y: 1.7 }), { u: 0, v: 1 });
});

test('回帰: 旧実装 Number(tag.x)||0 は位置なしを (0,0) にしてしまう', () => {
  for (const tag of [{ title: 'Tendon' }, { x: null, y: null }, { x: 'abc', y: NaN }]) {
    assert.deepEqual(legacyPosition(tag), { u: 0, v: 0 }, '旧実装は左上に集める');
    assert.equal(tagPinPosition(tag), null, '新実装は出さない');
  }
});

test('天丼デモのパック: 3スポットのタグ位置・写真と pack_version', () => {
  const pack = JSON.parse(read('packs/demo-tempura-01.json'));
  const manifest = JSON.parse(read('packs/manifest.json'));
  assert.equal(pack.pack_version, 18);
  assert.match(pack.updated_at, /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\+09:00$/);
  assert.equal(pack.published_at, '2026-11-26T00:00:00+09:00');

  const entry = manifest.facilities.find((f) => f.facility_id === 'demo-tempura-01');
  assert.equal(entry.pack_version, pack.pack_version);
  assert.equal(entry.updated_at, pack.updated_at);
  const sample = manifest.facilities.find((f) => f.facility_id === 'sample-tempura-01');
  assert.equal(sample.pack_version, 4);

  const byQr = (qr) => pack.spots.find((s) => s.identifiers && s.identifiers.qr === qr);
  // タグ配列の順の位置（en / ja 共通）
  const expect = {
    TENDN5: { spot_id: 'demo-tempura-01/tendon', image: 'packs/media/demo-tempura-01/tendon.jpg', pos: [[0.52, 0.48], [0.50, 0.70]] },
    EBTST7: { spot_id: 'demo-tempura-01/ebi-teishoku', image: 'packs/media/demo-tempura-01/ebiten-teishoku.jpg', pos: [[0.45, 0.38], [0.32, 0.72]] },
    KAKGD3: { spot_id: 'demo-tempura-01/kakiage-don', image: 'packs/media/demo-tempura-01/kakiage-don.jpg', pos: [[0.45, 0.45], [0.6, 0.64]] }, // ②食感はかき揚げの本体の上（v17、JOE が選んだ候補4の写真）
  };
  assert.equal(pack.spots.length, 3);
  for (const [qr, want] of Object.entries(expect)) {
    const spot = byQr(qr);
    assert.ok(spot, qr + ' が無い');
    assert.equal(spot.spot_id, want.spot_id);
    for (const lang of ['ja', 'en']) {
      const tags = spot.content[lang].tags;
      assert.equal(tags.length, want.pos.length, qr + '/' + lang + ' のタグ数');
      tags.forEach((tag, i) => {
        const [x, y] = want.pos[i];
        assert.equal(tag.x, x, qr + '/' + lang + '#' + i + ' x');
        assert.equal(tag.y, y, qr + '/' + lang + '#' + i + ' y');
        assert.deepEqual(tagPinPosition(tag), { u: x, v: y }, qr + '/' + lang + '#' + i);
      });
    }
    // 写真: パックが指すファイルが実在し、JPEG（SOI）であること
    assert.equal(spot.media.image, want.image, qr + ' の media.image');
    const img = fs.readFileSync(new URL('../' + want.image, import.meta.url));
    assert.ok(img.length > 1000, want.image + ' が小さすぎる');
    assert.equal(img[0], 0xff);
    assert.equal(img[1], 0xd8);
  }

  // confirmed_pack_version は今回変えていない（どのスポットにも未設定のまま）
  for (const qr of Object.keys(expect)) {
    assert.equal(byQr(qr).supervision.confirmed_pack_version, undefined, qr + ' の confirmed_pack_version');
  }
});

test('placeTags は位置の無いタグをピン（placed / tagGroup）に足さない', () => {
  const body = extractFunction(mainSrc, 'placeTags');
  assert.equal(body.includes('|| 0'), false, 'placeTags に || 0 が残っている');
  const call = body.indexOf('const pos = tagPinPosition(tag);');
  const skip = body.indexOf('if (!pos) return;');
  assert.notEqual(call, -1);
  assert.notEqual(skip, -1);
  assert.ok(call < skip);
  // 判定より前にアンカーを作ったり、tagGroup / placed に足したりしない
  assert.ok(skip < body.indexOf('new THREE.Group();\n', skip), 'アンカー生成は判定の後');
  assert.ok(skip < body.indexOf('tagGroup.add(anchor)'));
  assert.ok(skip < body.indexOf('placed.push('));
  assert.equal(body.slice(0, skip).includes('tagGroup.add('), false);
  assert.equal(body.slice(0, skip).includes('placed.push('), false);
  // u/v は判定関数の結果だけから取る。添字は元のタグ配列のもの
  assert.match(body, /u: pos\.u,/);
  assert.match(body, /v: pos\.v,/);
  assert.match(body, /tag, idx: i,/);
  // カメラの追跡は placeTags が作った placed だけを対象にする
  assert.match(body, /initTrackers\(placed\)/);
  assert.equal(mainSrc.includes('Number(tag.x)'), false);
  assert.equal(mainSrc.includes('Number(tag.y)'), false);
});

test('タグカードは位置の有無に関係なく全件描画される', () => {
  const placeBody = extractFunction(mainSrc, 'placeTags');
  assert.equal(placeBody.includes('tag-cards'), false, 'placeTags はカードを触らない');
  const cardAt = mainSrc.indexOf('div.dataset.tagIndex = String(i);');
  assert.notEqual(cardAt, -1);
  const loopAt = mainSrc.lastIndexOf('(r.tags || []).forEach((tag, i) => {', cardAt);
  assert.notEqual(loopAt, -1);
  const loop = mainSrc.slice(loopAt, cardAt);
  assert.equal(loop.includes('tagPinPosition'), false);
  assert.equal(loop.includes('return'), false);
  assert.equal(/\.x\b|\.y\b/.test(loop), false);
});

test('不変条件: CNAME・title・workers・ai-config・後読み正規表現', () => {
  const cname = fs.readFileSync(new URL('../CNAME', import.meta.url));
  assert.equal(cname.length, 14);
  assert.equal(cname.toString('utf8'), 'culturelens.jp');
  const html = read('index.html');
  assert.equal(html.includes('<title>拡張翻訳 - CultureLens</title>'), true);
  assert.equal(fs.existsSync(new URL('../workers', import.meta.url)), false);
  // #12 では ai-config.js は質問機能の設定として出荷している（#15 とは違う）
  assert.equal(fs.existsSync(new URL('../ai-config.js', import.meta.url)), true);
  assert.match(html, /<script src="\.\/ai-config\.js\?v=[\w-]+"><\/script>/);
  assert.equal(html.includes('main.js?v=20261209-1'), true);

  const root = new URL('../', import.meta.url);
  const shipped = [];
  const walk = (dir) => {
    for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
      if (ent.name.startsWith('.') || ent.name === 'node_modules' || ent.name === 'test') continue;
      const u = new URL(ent.name + (ent.isDirectory() ? '/' : ''), dir);
      if (ent.isDirectory()) walk(u);
      else if (/\.(m?js|html)$/.test(ent.name)) shipped.push(u);
    }
  };
  walk(root);
  assert.ok(shipped.length > 0);
  for (const u of shipped) {
    const src = fs.readFileSync(u, 'utf8');
    assert.equal(/\(\?<[=!]/.test(src), false, '後読み: ' + u.pathname);
  }
});
