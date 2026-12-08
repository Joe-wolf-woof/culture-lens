import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import fs from 'node:fs';
import test from 'node:test';
import { MOCK_RESULT, BEAR_TAG_POS, pickDemoSample } from '../engine/translate-engine.js';

/* デモの木彫り熊の見本写真（#demo-bear-photo）と、その上のタグ・下のキャプション。
   main.js は THREE とブラウザ API を読み込むので import せず、出荷するソースから関数を取り出して検査する。 */
const require = createRequire(import.meta.url);
const I18n = require('../i18n.js');
const read = (rel) => fs.readFileSync(new URL('../' + rel, import.meta.url), 'utf8');
const mainSrc = read('main.js');
const html = read('index.html');
const BEAR_PATH = 'assets/demo/bear.jpg';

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

test('(a) コードが参照するデモ熊の写真のパスは assets/demo/bear.jpg', () => {
  const m = /const DEMO_BEAR_PHOTO = '([^']+)';/.exec(mainSrc);
  assert.ok(m, 'DEMO_BEAR_PHOTO が main.js に無い');
  assert.equal(m[1], BEAR_PATH);
  // 写真は必要になったときだけ JS が src を入れる（HTML に src を書かない＝最初から 404 を出さない）
  const tag = /<img id="demo-bear-photo"[^>]*>/.exec(html);
  assert.ok(tag, '#demo-bear-photo が index.html に無い');
  assert.equal(/\ssrc=/.test(tag[0]), false, tag[0]);
  assert.equal(/class="hidden"/.test(tag[0]), true, tag[0]);
  // #camera / #photo の後ろ、#gl（ピン）より前（DOM 順で #gl が上に描かれる）
  const at = (s) => html.indexOf(s);
  assert.ok(at('<video id="camera"') < at('<img id="demo-bear-photo"'));
  assert.ok(at('<img id="photo"') < at('<img id="demo-bear-photo"'));
  assert.ok(at('<img id="demo-bear-photo"') < at('<canvas id="gl">'));
  // キャプションは #photo-caption の直後（#photo-card の中）
  assert.ok(at('<div id="photo-caption">') < at('<p id="demo-bear-caption" class="hidden">'));
  assert.ok(at('<p id="demo-bear-caption"') < at('<div id="photo-bar"'));
});

test('(b) assets/demo/bear.jpg は置いても置かなくてもよい（置いたら JPEG であること）', () => {
  /* 写真の元ファイルは後で届く。今は置いていないので「無い」が正しい状態。
     ただ「無いこと」を必須にすると、写真を1つ置いただけでこのテストが落ちてしまう
     （「後で置くだけで完成」にならない）。そこで、無ければ 404 の扱い（読み込み失敗で hidden のまま）を確かめ、
     あれば JPEG であることだけを確かめる。 */
  const url = new URL('../' + BEAR_PATH, import.meta.url);
  if (fs.existsSync(url)) {
    const head = fs.readFileSync(url).subarray(0, 3);
    assert.deepEqual([...head], [0xff, 0xd8, 0xff], BEAR_PATH + ' が JPEG ではない');
  }
  // 読み込み失敗（404）では src を外し、写真もキャプションも出さない
  assert.match(mainSrc, /\$\('demo-bear-photo'\)\.addEventListener\('error', \(\) => \{\s*demoBearState = 'missing';\s*\$\('demo-bear-photo'\)\.removeAttribute\('src'\);\s*applyDemoBearPhoto\(\);/);
  const shown = extractFunction(mainSrc, 'demoBearShown');
  assert.equal(shown.includes("demoBearState === 'ok'"), true);
  const apply = extractFunction(mainSrc, 'applyDemoBearPhoto');
  assert.equal(apply.includes("$('demo-bear-photo').classList.toggle('hidden', !on)"), true);
  // キャプションは熊の結果を出しているときだけ（熊デモのカメラONだけでは出さない）
  assert.equal(apply.includes("$('demo-bear-caption').classList.toggle('hidden', !cap)"), true);
  assert.equal(extractFunction(mainSrc, 'demoBearCaptionShown').includes('demoBearWanted && demoBearShown()'), true);
  assert.equal(apply.includes('relayoutPlacedTags()'), true);
});

test('(c) 木彫り熊の見本のタグは3つ（木彫りの熊・観葉植物・障子）で、位置は有限の数', () => {
  assert.equal(pickDemoSample('').id, 'bear');
  assert.equal(pickDemoSample('').result, MOCK_RESULT);
  const tags = MOCK_RESULT.tags;
  assert.equal(tags.length, 3);
  assert.deepEqual(tags.map((t) => t.title_ja), ['木彫りの熊', '観葉植物', '障子']);
  assert.deepEqual(tags.map((t) => t.title), ['Carved wooden bear', 'Houseplant', 'Shoji screen']);
  assert.deepEqual(tags.map((t) => t.title_zh), ['木雕熊', '观叶植物', '障子纸门']);
  assert.deepEqual(tags.map((t) => t.title_ko), ['나무 곰 조각', '관엽식물', '쇼지 문']);
  for (const tag of tags) {
    for (const f of ['title', 'title_ja', 'title_zh', 'title_ko']) assert.ok(typeof tag[f] === 'string' && tag[f].trim(), tag.title + ' ' + f);
    assert.equal(typeof tag.x, 'number');
    assert.equal(typeof tag.y, 'number');
    assert.ok(Number.isFinite(tag.x) && Number.isFinite(tag.y), tag.title);
    assert.ok(tag.x >= 0 && tag.x <= 1 && tag.y >= 0 && tag.y <= 1, tag.title);
  }
  // 位置は BEAR_TAG_POS の1か所から来る（写真が届いたらそこだけ直す）
  assert.deepEqual(tags.map((t) => ({ x: t.x, y: t.y })), [BEAR_TAG_POS.bear, BEAR_TAG_POS.plant, BEAR_TAG_POS.shoji]);
  // ②観葉植物の点は写真の葉のまとまり（x 0.15〜0.5、y 0.15〜0.42）の中で、③障子の点とは離す
  const plant = BEAR_TAG_POS.plant;
  assert.ok(plant.x >= 0.15 && plant.x <= 0.5 && plant.y >= 0.15 && plant.y <= 0.42, JSON.stringify(plant));
  assert.ok(Math.hypot(plant.x - BEAR_TAG_POS.shoji.x, plant.y - BEAR_TAG_POS.shoji.y) >= 0.12, 'plant pin too close to shoji pin');
});

test('(d) キャプションは4言語あり、ja は決めた文と一致する', () => {
  const entry = I18n.STRINGS.demo_bear_caption;
  assert.ok(entry, 'demo_bear_caption が i18n.js に無い');
  assert.equal(I18n.t('ja', 'demo_bear_caption'), '北海道の民芸品の木彫り熊。後ろに障子、左に観葉植物が写っています。');
  for (const lang of ['en', 'zh', 'ko']) {
    assert.equal(typeof entry[lang], 'string', lang);
    assert.ok(entry[lang].trim(), lang);
    assert.notEqual(entry[lang], entry.ja, lang);
  }
  assert.match(entry.en, /shoji/);
  assert.match(entry.en, /houseplant/);
  // 写真で見えないホクレンのマークはキャプションに書かない
  for (const lang of ['en', 'ja', 'zh', 'ko']) assert.doesNotMatch(entry[lang], /Hokuren|ホクレン|北联|호쿠렌/, lang);
  // 言語切替でキャプションも出し直す
  assert.equal(extractFunction(mainSrc, 'setResultLang').includes('renderDemoBearCaption()'), true);
});

test('写真はデモの木彫り熊（source demo かつ sample_id bear）のときだけ', () => {
  const isDemoBearResult = new Function(extractFunction(mainSrc, 'isDemoBearResult') + '\nreturn isDemoBearResult;')();
  assert.equal(isDemoBearResult({ ...MOCK_RESULT, source: 'demo', sample_id: 'bear' }), true);
  assert.equal(isDemoBearResult({ ...MOCK_RESULT, source: 'demo', sample_id: 'tea' }), false);
  assert.equal(isDemoBearResult({ ...MOCK_RESULT, source: 'mock', sample_id: 'bear' }), false);
  assert.equal(isDemoBearResult({ ...MOCK_RESULT, source: 'registered' }), false);
  assert.equal(isDemoBearResult({ ...MOCK_RESULT, source: 'gemini (x)' }), false);
  assert.equal(isDemoBearResult(null), false);
  // 結果を出すたびに判定し直す（別の見本・登録表示・AI生成で隠れる）。デモを外したとき・自分の写真を出したときも隠す
  assert.equal(extractFunction(mainSrc, 'renderResult').includes('updateDemoBearPhoto(r)'), true);
  assert.equal(extractFunction(mainSrc, 'showPhoto').includes('updateDemoBearPhoto(null)'), true);
  assert.match(mainSrc, /\$\('chk-demo'\)\.addEventListener\('change', \(\) => \{\s*\/\/[^\n]*\n\s*if \(!\$\('chk-demo'\)\.checked\) updateDemoBearPhoto\(null\);/);
});

test('ピンの基準: 熊の写真を出している間はその写真の contain の矩形', () => {
  const make = new Function('$', 'state', `
    let photoMode = state.photoMode;
    const video = state.video;
    const demoBearShown = () => state.bear;
    ${extractFunction(mainSrc, 'renderedMediaRect')}
    return renderedMediaRect;
  `);
  const els = {
    stage: { clientWidth: 300, clientHeight: 400 },
    'demo-bear-photo': { naturalWidth: 1200, naturalHeight: 900 },
    photo: { naturalWidth: 100, naturalHeight: 400 },
  };
  const $ = (id) => els[id];
  const liveVideo = { videoWidth: 640, videoHeight: 480, classList: { contains: () => false } };

  // 熊の写真（4:3）を 300x400 のステージに contain → 幅いっぱい、上下に黒帯
  const bear = make($, { photoMode: false, video: liveVideo, bear: true })();
  assert.equal(bear.dw, 300);
  assert.equal(bear.dh, 225);
  assert.equal(bear.ox, 0);
  assert.equal(bear.oy, 87.5);
  assert.equal(bear.top, 87.5);
  assert.equal(bear.bottom, 312.5);
  // 写真モードより優先（熊の写真は #photo の上に重なる）
  assert.deepEqual(make($, { photoMode: true, video: liveVideo, bear: true })(), bear);

  // 熊の写真を出していなければ従来どおり: 写真モードは #photo、映像があればカメラ（cover）、無ければステージ全体
  const photo = make($, { photoMode: true, video: liveVideo, bear: false })();
  assert.equal(photo.dw, 100);
  assert.equal(photo.dh, 400);
  const cam = make($, { photoMode: false, video: liveVideo, bear: false })();
  assert.equal(cam.dh, 400);
  assert.ok(cam.dw > 300);
  const none = make($, { photoMode: false, video: { videoWidth: 0 }, bear: false })();
  assert.deepEqual([none.ox, none.oy, none.dw, none.dh], [0, 0, 300, 400]);
});
