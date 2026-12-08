import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import { createRequire } from 'node:module';
import { pickDemoSample, MOCK_RESULT } from '../engine/translate-engine.js';

/* 熊デモ（?demo=1・登録スポット／施設の文脈なし）のカメラの流れ（JOE 2026-12-08 19:13）。
   1) カメラONで getUserMedia を呼ばず、熊の写真だけをステージに出す（タグ・字幕・キャプションは出さない）
   2) 拡張翻訳で、その写真の上にタグ・字幕・キャプションが出る
   3) カメラON前は拡張翻訳を押せない（ほかの入力があれば押せる）
   4) もう一度カメラボタンで OFF（写真を隠す・結果の文は残す・空間タグは隠す）
   main.js は THREE とブラウザ API を読むので import せず、出荷するソースから関数を取り出して、偽の DOM の上で動かす。 */
const read = (rel) => fs.readFileSync(new URL('../' + rel, import.meta.url), 'utf8');
const mainSrc = read('main.js');
const BEAR_PATH = 'assets/demo/bear.jpg';

function extractFunction(src, name) {
  const re = new RegExp('(?:async )?function ' + name + '\\(');
  const m = re.exec(src);
  assert.ok(m, name + ' が main.js に無い');
  const start = m.index;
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

function classList(initial) {
  const set = new Set(initial || []);
  return {
    add: (c) => set.add(c),
    remove: (c) => set.delete(c),
    contains: (c) => set.has(c),
    toggle: (c, force) => {
      const on = force === undefined ? !set.has(c) : !!force;
      if (on) set.add(c); else set.delete(c);
      return on;
    },
  };
}
function el(extra) {
  const node = { classList: classList(extra && extra.classes), attrs: {}, ...extra };
  node.removeAttribute = (k) => { delete node[k]; };
  return node;
}

const FUNCS = [
  'demoParamOn', 'demoBearCameraMode', 'cameraLooksOn', 'startDemoBearCamera', 'stopDemoBearCamera',
  'toggleCamera', 'startCamera', 'stopCamera', 'hasTranslateInput', 'updateTranslateEnabled',
  'isDemoBearResult', 'demoBearShown', 'demoBearCaptionShown', 'applyDemoBearPhoto', 'updateDemoBearPhoto',
  'updateCameraButton', 'applyResultVisibility',
];

function makePage({ search = '?demo=1&lang=ja', ctx = null, demoChecked = null } = {}) {
  const els = {
    'chk-demo': el({ checked: demoChecked === null ? /[?&]demo=(1|true)\b/.test(search) : demoChecked }),
    'demo-bear-photo': el({ classes: ['hidden'], naturalWidth: 0, naturalHeight: 0 }),
    'demo-bear-caption': el({ classes: ['hidden'] }),
    'btn-camera': el({ classes: ['off'], label: 'ON' }),
    'btn-translate': el({ disabled: true }),
    'btn-record': el({ disabled: false }),
    'btn-shutter': el({ disabled: true }),
    'subtitle-bar': el({ classes: ['hidden'] }),
    transcript: el({ value: '' }),
  };
  const calls = { getUserMedia: 0, status: [] };
  const env = {
    $: (id) => els[id],
    location: { search },
    navigator: { mediaDevices: { getUserMedia: async () => { calls.getUserMedia++; return { getTracks: () => [] }; } } },
    facilityContext: ctx,
    setStatus: (k) => calls.status.push(k),
    setPictLabel: (node, _p, text) => { node.label = text; },
  };
  const body = `
    let stream = null; let cameraState = 'off'; let translateBusy = false;
    let photoMode = false; let currentPhoto = null; let recognition = null;
    let demoBearCameraOn = false; let demoBearWanted = false; let demoBearState = 'idle';
    let lastResult = null; let hasResult = false; let resultVisible = true; let placedTags = [];
    const DEMO_BEAR_PHOTO = '${BEAR_PATH}';
    const tagGroup = { visible: true };
    const video = { srcObject: null };
    const noop = () => {};
    const renderControlsTexts = noop, renderPhotoCard = noop, hideCameraUnavailable = noop, showCameraUnavailable = noop;
    const startQrScan = noop, stopQrScan = noop, stopTracking = noop, relayoutPlacedTags = noop, renderDemoBearCaption = noop;
    ${FUNCS.map((n) => extractFunction(mainSrc, n)).join('\n')}
    return {
      toggleCamera, startCamera, stopCamera, demoBearCameraMode, updateTranslateEnabled, demoBearShown,
      // 写真の読み込み完了（main.js の load ハンドラと同じ）
      loadBear() { $('demo-bear-photo').naturalWidth = 720; $('demo-bear-photo').naturalHeight = 960; demoBearState = 'ok'; applyDemoBearPhoto(); },
      // renderResult のうち、写真・字幕・タグの表示に関わる部分
      showResult(r) { hasResult = true; lastResult = r; updateDemoBearPhoto(r); placedTags = r.tags || []; applyResultVisibility(); },
      state: () => ({ stream, demoBearCameraOn, demoBearWanted, demoBearState, tagsVisible: tagGroup.visible }),
    };`;
  const page = new Function(...Object.keys(env), body)(...Object.values(env));
  const hidden = (id) => els[id].classList.contains('hidden');
  return { page, els, calls, hidden };
}
const bearResult = () => ({ ...pickDemoSample('').result, source: 'demo', sample_id: pickDemoSample('').id });

test('熊デモの対象: ?demo=1（または true）で、スポット／施設の文脈が無いときだけ', () => {
  assert.equal(makePage({ search: '?demo=1&lang=ja', ctx: { source: 'link', lang: 'ja' } }).page.demoBearCameraMode(), true);
  assert.equal(makePage({ search: '?demo=1', ctx: null }).page.demoBearCameraMode(), true);
  assert.equal(makePage({ search: '?demo=true&lang=en', ctx: { source: 'link', lang: 'en' } }).page.demoBearCameraMode(), true);
  // s= / f= のある登録スポット・施設は対象外（?demo=1 があっても）
  assert.equal(makePage({ search: '?demo=1&s=TENDN5', ctx: { source: 'spot', spotCode: 'TENDN5' } }).page.demoBearCameraMode(), false);
  assert.equal(makePage({ search: '?demo=1&s=EBTST7&lang=ja', ctx: { source: 'spot', spotCode: 'EBTST7' } }).page.demoBearCameraMode(), false);
  assert.equal(makePage({ search: '?demo=1&f=demo-tempura-01', ctx: { source: 'facility', facilityId: 'demo-tempura-01' } }).page.demoBearCameraMode(), false);
  // demo なしの本番は対象外
  assert.equal(makePage({ search: '?lang=ja', ctx: { source: 'link', lang: 'ja' } }).page.demoBearCameraMode(), false);
  assert.equal(makePage({ search: '', ctx: null }).page.demoBearCameraMode(), false);
  // デモのチェックを外したら本番どおり
  assert.equal(makePage({ search: '?demo=1&lang=ja', demoChecked: false }).page.demoBearCameraMode(), false);
});

/* 本物の facility-context.js で URL から文脈を作る（ツアー漏れ: Cursor 二次レビュー／JOE 2026-12-08 20:00） */
const Facility = createRequire(import.meta.url)('../facility-context.js');
function memStorage(init) {
  const m = new Map(Object.entries(init || {}));
  return { getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)) };
}
function pageFor(href, storage) {
  const u = new URL(href);
  const ctx = Facility.init({ location: { href }, sessionStorage: storage || memStorage() });
  return makePage({ search: u.search, ctx });
}
const TOUR_URLS = [
  'https://culturelens.example/?demo=1&t=asakusa-walk',
  'https://culturelens.example/?demo=1&t=asakusa-walk&lang=ja',
  'https://culturelens.example/t/asakusa-walk?demo=1',
  'https://culturelens.example/t/asakusa-walk?demo=1&lang=ja',
];

test('熊デモの対象（許可リスト）: 文脈なし／source=link だけ。t=（クエリ・パス形式）は対象外', () => {
  // JOE の熊URL は source='link' で熊デモのまま
  assert.equal(Facility.parseFacilityContext('https://culturelens.example/?demo=1&lang=ja').source, 'link');
  assert.equal(pageFor('https://culturelens.example/?demo=1&lang=ja').page.demoBearCameraMode(), true);
  assert.equal(pageFor('https://culturelens.example/?demo=1').page.demoBearCameraMode(), true);
  for (const href of TOUR_URLS) {
    assert.equal(Facility.parseFacilityContext(href).source, 'tour', href);
    assert.equal(pageFor(href).page.demoBearCameraMode(), false, href);
  }
  // s= / f=（パス形式も）は対象外のまま
  for (const href of [
    'https://culturelens.example/?demo=1&s=TENDN5',
    'https://culturelens.example/s/TENDN5?demo=1',
    'https://culturelens.example/?demo=1&f=demo-tempura-01',
    'https://culturelens.example/f/demo-tempura-01?demo=1&lang=ja',
  ]) {
    assert.equal(pageFor(href).page.demoBearCameraMode(), false, href);
  }
  // 未知の source（将来の入口）も熊デモにしない
  assert.equal(makePage({ search: '?demo=1', ctx: { source: 'other' } }).page.demoBearCameraMode(), false);
});

test('?demo=1&t=…（クエリ・パス形式）: カメラONで本番と同じく getUserMedia を呼ぶ', async () => {
  for (const href of TOUR_URLS) {
    const { page, els, calls, hidden } = pageFor(href);
    await page.toggleCamera();
    assert.equal(calls.getUserMedia, 1, href);
    assert.ok(page.state().stream, href);
    assert.equal(page.state().demoBearCameraOn, false, href);
    assert.equal(hidden('demo-bear-photo'), true, href);
    assert.equal(els['demo-bear-photo'].src, undefined, href);
    assert.equal(calls.status.at(-1), 'status_camera_on', href);
  }
});

test('セッション復元: ?demo=1 だけで開くと前の tour/spot 文脈が復元され、熊デモにならない（?demo=1&lang=ja は上書きして熊デモ）', () => {
  for (const prev of ['https://culturelens.example/?t=asakusa-walk', 'https://culturelens.example/?s=TENDN5']) {
    const storage = memStorage();
    Facility.init({ location: { href: prev }, sessionStorage: storage });
    assert.equal(pageFor('https://culturelens.example/?demo=1', storage).page.demoBearCameraMode(), false, prev);
    // lang つきの熊URL は link で上書きされるので熊デモ
    assert.equal(pageFor('https://culturelens.example/?demo=1&lang=ja', storage).page.demoBearCameraMode(), true, prev);
  }
});

test('熊デモ: カメラON前は拡張翻訳を押せない。テキストを入れたら押せる', () => {
  const { page, els } = makePage();
  page.updateTranslateEnabled();
  assert.equal(els['btn-translate'].disabled, true);
  els.transcript.value = '木彫りの熊';
  page.updateTranslateEnabled();
  assert.equal(els['btn-translate'].disabled, false);
});

test('s= ありのデモは今までどおり、カメラOFFでもデモのチェックだけで拡張翻訳を押せる', () => {
  const { page, els } = makePage({ search: '?demo=1&s=TENDN5', ctx: { source: 'spot', spotCode: 'TENDN5' } });
  page.updateTranslateEnabled();
  assert.equal(els['btn-translate'].disabled, false);
});

test('熊デモのカメラON: getUserMedia を呼ばず、写真だけを出す（タグ・字幕・キャプションは出さない）', async () => {
  const { page, els, calls, hidden } = makePage();
  await page.toggleCamera();
  assert.equal(calls.getUserMedia, 0);
  assert.equal(page.state().stream, null);
  assert.equal(page.state().demoBearCameraOn, true);
  // 写真はここで先読みする
  assert.equal(els['demo-bear-photo'].src, BEAR_PATH);
  // カメラボタンは本番と同じ規則（ON 中は「OFF」、.off なし）
  assert.equal(els['btn-camera'].label, 'OFF');
  assert.equal(els['btn-camera'].classList.contains('off'), false);
  // ステータスは実カメラの「カメラ起動中（背面）」ではなく「写真を表示中」
  assert.equal(calls.status.at(-1), 'status_photo');
  assert.notEqual(calls.status.at(-1), 'status_camera_on');
  // 読み込みが終わるまでは出さない（壊れた画像を見せない）
  assert.equal(hidden('demo-bear-photo'), true);
  page.loadBear();
  assert.equal(hidden('demo-bear-photo'), false);
  assert.equal(hidden('demo-bear-caption'), true);
  assert.equal(hidden('subtitle-bar'), true);
  assert.equal(page.state().demoBearWanted, false);
  // 写真が入力になるので、拡張翻訳を押せる
  assert.equal(els['btn-translate'].disabled, false);
});

test('熊デモ: カメラONのあと拡張翻訳で、写真の上にタグ・字幕・キャプションが出る', async () => {
  const { page, hidden } = makePage();
  await page.toggleCamera();
  page.loadBear();
  const r = bearResult();
  assert.equal(r.sample_id, 'bear');
  assert.equal(r.tags, MOCK_RESULT.tags);
  page.showResult(r);
  assert.equal(hidden('demo-bear-photo'), false);
  assert.equal(hidden('demo-bear-caption'), false);
  assert.equal(hidden('subtitle-bar'), false);
  assert.equal(page.state().tagsVisible, true);
  assert.equal(page.demoBearShown(), true);
});

test('熊デモ: もう一度カメラボタンで OFF（写真を隠す・字幕は残す・空間タグは隠す）', async () => {
  const { page, els, calls, hidden } = makePage();
  await page.toggleCamera();
  page.loadBear();
  page.showResult(bearResult());
  await page.toggleCamera();
  assert.equal(calls.getUserMedia, 0);
  assert.equal(page.state().demoBearCameraOn, false);
  assert.equal(hidden('demo-bear-photo'), true);
  assert.equal(hidden('demo-bear-caption'), true);
  assert.equal(hidden('subtitle-bar'), false); // 結果の文は読める
  assert.equal(page.state().tagsVisible, false); // 空間タグは隠す
  assert.equal(els['btn-camera'].label, 'ON');
  assert.equal(els['btn-camera'].classList.contains('off'), true);
  assert.equal(calls.status.at(-1), 'status_camera_off');
  assert.equal(els['btn-translate'].disabled, true); // 入力が無くなったので本番どおり押せない
  // もう一度 ON で写真が戻る（getUserMedia は呼ばない）
  await page.toggleCamera();
  assert.equal(calls.getUserMedia, 0);
  assert.equal(hidden('demo-bear-photo'), false);
});

test('demo なしの本番、s= ありのデモは、カメラONで今までどおり getUserMedia を呼ぶ', async () => {
  for (const opts of [
    { search: '?lang=ja', ctx: { source: 'link', lang: 'ja' } },
    { search: '', ctx: null },
    { search: '?demo=1&s=TENDN5', ctx: { source: 'spot', spotCode: 'TENDN5' } },
    { search: '?demo=1&f=demo-tempura-01', ctx: { source: 'facility', facilityId: 'demo-tempura-01' } },
  ]) {
    const { page, els, calls, hidden } = makePage(opts);
    await page.toggleCamera();
    assert.equal(calls.getUserMedia, 1, opts.search);
    assert.ok(page.state().stream, opts.search);
    assert.equal(page.state().demoBearCameraOn, false, opts.search);
    assert.equal(hidden('demo-bear-photo'), true, opts.search);
    assert.equal(els['demo-bear-photo'].src, undefined, opts.search);
    assert.equal(calls.status.at(-1), 'status_camera_on', opts.search);
    assert.equal(els['btn-camera'].label, 'OFF', opts.search);
  }
});

test('入口の配線: 自分の写真を選ぶ・デモを外すと、熊デモの写真カメラは OFF', () => {
  assert.match(extractFunction(mainSrc, 'showPhoto'), /if \(demoBearCameraOn\) \{ demoBearCameraOn = false; updateCameraButton\(\); renderPhotoCard\(\); \}\s*updateDemoBearPhoto\(null\);/);
  assert.match(mainSrc, /if \(!\$\('chk-demo'\)\.checked && demoBearCameraOn\) stopDemoBearCamera\(\);/);
  // 写真カードの「カメラON」誘導も同じ入口（startCamera）を通る
  assert.match(mainSrc, /\$\('btn-photo-cta'\)\.addEventListener\('click', \(\) => \{ if \(!cameraLooksOn\(\)\) startCamera\(\); \}\);/);
});
