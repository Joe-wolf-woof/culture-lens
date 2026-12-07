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

test('天丼デモのパック: TENDN5 のタグ位置と pack_version', () => {
  const pack = JSON.parse(read('packs/demo-tempura-01.json'));
  const manifest = JSON.parse(read('packs/manifest.json'));
  assert.equal(pack.pack_version, 12);
  assert.match(pack.updated_at, /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\+09:00$/);
  assert.equal(pack.published_at, '2026-11-26T00:00:00+09:00');

  const entry = manifest.facilities.find((f) => f.facility_id === 'demo-tempura-01');
  assert.equal(entry.pack_version, pack.pack_version);
  assert.equal(entry.updated_at, pack.updated_at);
  const sample = manifest.facilities.find((f) => f.facility_id === 'sample-tempura-01');
  assert.equal(sample.pack_version, 2);

  const byQr = (qr) => pack.spots.find((s) => s.identifiers && s.identifiers.qr === qr);
  const tendon = byQr('TENDN5');
  assert.equal(tendon.spot_id, 'demo-tempura-01/tendon');
  const expect = {
    ja: { '天丼': [0.52, 0.48], 'タレ': [0.50, 0.70] },
    en: { 'Tendon': [0.52, 0.48], 'Tare sauce': [0.50, 0.70] },
  };
  for (const lang of ['ja', 'en']) {
    const tags = tendon.content[lang].tags;
    assert.equal(tags.length, 2);
    for (const tag of tags) {
      const want = expect[lang][tag.title];
      assert.ok(want, lang + ' に想定外のタグ ' + tag.title);
      assert.equal(tag.x, want[0]);
      assert.equal(tag.y, want[1]);
      assert.deepEqual(tagPinPosition(tag), { u: want[0], v: want[1] });
    }
  }

  const confirmed = { TENDN5: 5, EBTST7: 6, KAKGD3: 7 };
  for (const [qr, v] of Object.entries(confirmed)) {
    assert.equal(byQr(qr).supervision.confirmed_pack_version, v, qr + ' の confirmed_pack_version');
  }
  for (const qr of ['EBTST7', 'KAKGD3']) {
    for (const lang of Object.keys(byQr(qr).content)) {
      for (const tag of byQr(qr).content[lang].tags || []) {
        assert.equal('x' in tag, false, qr + '/' + lang + ' に x がある');
        assert.equal('y' in tag, false, qr + '/' + lang + ' に y がある');
      }
    }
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
  assert.equal(fs.existsSync(new URL('../ai-config.js', import.meta.url)), false);
  assert.equal(html.includes('main.js?v=20261208-1'), true);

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
