'use strict';
/* 写真のピンをタップしたとき、そのタップの click が品目リストの行に当たらないこと。
   本番で起きた順（タッチ）: pointerup → ピンの処理がタグカードへ focus（preventScroll:false）
   → ページが約1000px スクロール → 同じ座標の click が「スクロール後のヒットテスト」で
   海老天ぷら定食の行に当たり displaySpot が走る。
   ブラウザ無しで再現するため、main.js からピン処理（pickTagAt）と登録行を取り出し、
   スクロールで指の下の要素が変わる小さなページのスタブで動かす。 */
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');

const main = fs.readFileSync(path.join(__dirname, '..', 'main.js'), 'utf8');

function extractFunction(src, name) {
  const start = src.indexOf('function ' + name + '(');
  assert.ok(start !== -1, name);
  let i = src.indexOf('{', start);
  let depth = 0;
  for (; i < src.length; i++) {
    if (src[i] === '{') depth++;
    else if (src[i] === '}') { depth--; if (depth === 0) return src.slice(start, i + 1); }
  }
  throw new Error('unbalanced ' + name);
}

// 修正後: main.js の本文そのもの（関数＋ステージへの登録行）
function currentHandlerSource() {
  const reg = main.match(/\$\('stage'\)\.addEventListener\('(\w+)', pickTagAt\);/);
  assert.ok(reg, 'stage listener for pickTagAt is registered');
  return extractFunction(main, 'pickTagAt') + '\n' + reg[0];
}

// 修正前（7132423 の main.js:711–732）の handler の写し。テストが不具合を捉えることの確認用
const OLD_HANDLER = `
$('stage').addEventListener('pointerup', (ev) => {
  if (!placedTags.length || (ev.target && ev.target.closest && ev.target.closest('button'))) return;
  const rect = canvas.getBoundingClientRect();
  if (!rect.width || !rect.height) return;
  tagPointer.set(
    ((ev.clientX - rect.left) / rect.width) * 2 - 1,
    -((ev.clientY - rect.top) / rect.height) * 2 + 1
  );
  tagRaycaster.setFromCamera(tagPointer, cam3d);
  const hits = tagRaycaster.intersectObjects(placedTags.flatMap((p) => [p.label, p.dot]), false);
  if (!hits.length) return;
  const item = placedTags.find((p) => p.label === hits[0].object || p.dot === hits[0].object);
  if (!item) return;
  document.querySelectorAll('#tag-cards .tag-card').forEach((c) => c.classList.remove('is-picked'));
  const card = document.querySelector('#tag-cards .tag-card[data-tag-index="' + item.idx + '"]');
  if (!card) return;
  card.classList.add('is-picked');
  card.tabIndex = -1;
  const title = tagTitle(item.tag);
  if (title) card.title = title;
  try { card.focus({ preventScroll: false }); } catch (e) { card.scrollIntoView({ block: 'nearest' }); }
});`;

/* 小さなページ: ステージ（写真とピン）、タグカード2枚、品目リストの行（海老天ぷら定食）。
   カードへの focus（preventScroll:false）でページが 1000px スクロールし、
   スクロール後は同じ画面座標の下に品目リストの行が来る。 */
function makePage(handlerSource) {
  const page = { scrollY: 0, activeElement: null, currentSpotId: 'TENDN5', displaySpotCalls: [] };
  const classList = () => {
    const s = new Set();
    return { add: (c) => s.add(c), remove: (c) => s.delete(c), contains: (c) => s.has(c) };
  };
  const makeEl = (name, extra) => {
    const el = { name, listeners: {}, classList: classList(), closest: () => null, ...extra };
    el.addEventListener = (type, fn) => { (el.listeners[type] = el.listeners[type] || []).push(fn); };
    return el;
  };
  const stage = makeEl('stage');
  const cards = [0, 1].map((i) => makeEl('tag-card-' + i, {
    dataset: { tagIndex: String(i) },
    focus(opts) {
      page.activeElement = this;
      if (!(opts && opts.preventScroll)) page.scrollY = 1000;
    },
    scrollIntoView() { page.scrollY = 1000; },
  }));
  const menuRow = makeEl('spot-row EBITEN', { dataset: { spotId: 'EBITEN' } });
  // main.js:1631 と同じ: 行の click で displaySpot(sp, pack, 'facility-list')
  const displaySpot = (sp, pack, via) => { page.displaySpotCalls.push(via); page.currentSpotId = sp.spot_id; };
  menuRow.addEventListener('click', () => displaySpot({ spot_id: 'EBITEN' }, {}, 'facility-list'));

  // 画面座標 → 指の下の要素。スクロール前はステージ、スクロール後は品目リストの行
  page.hitTest = () => (page.scrollY >= 1000 ? menuRow : stage);
  page.dispatch = (target, type, init) => {
    const ev = { type, target, ...init };
    for (const fn of target.listeners[type] || []) fn(ev);
  };

  const document = {
    querySelectorAll: (sel) => (sel === '#tag-cards .tag-card' ? cards : []),
    querySelector: (sel) => {
      const m = sel.match(/^#tag-cards \.tag-card\[data-tag-index="(\d+)"\]$/);
      return m ? cards.find((c) => c.dataset.tagIndex === m[1]) || null : null;
    },
  };
  // 写真の上のピン: 2つ目のタグのラベルに当たる（three.js の raycaster をスタブ）
  const placedTags = [0, 1].map((i) => ({ label: { id: 'label' + i }, dot: { id: 'dot' + i }, tag: { title: 'Tag ' + i }, idx: i }));
  const tagRaycaster = {
    setFromCamera(p) { this.p = { x: p.x, y: p.y }; },
    intersectObjects() { return [{ object: placedTags[1].label }]; },
  };
  const tagPointer = { set(x, y) { this.x = x; this.y = y; } };
  const canvas = { getBoundingClientRect: () => ({ left: 0, top: 100, width: 390, height: 520 }) };
  const $ = (id) => (id === 'stage' ? stage : null);
  const tagTitle = (tag) => tag.title;

  new Function('$', 'document', 'placedTags', 'tagRaycaster', 'tagPointer', 'canvas', 'cam3d', 'tagTitle',
    handlerSource)($, document, placedTags, tagRaycaster, tagPointer, canvas, {}, tagTitle);

  // タッチのタップ: pointerup → （その間のスクロール）→ 同じ座標の click をその時点のヒットテストで配る
  page.touchTap = (x, y) => {
    page.dispatch(page.hitTest(x, y), 'pointerup', { clientX: x, clientY: y, pointerType: 'touch' });
    page.dispatch(page.hitTest(x, y), 'click', { clientX: x, clientY: y });
  };
  page.cards = cards;
  return page;
}

function assertPinTapKeepsSpot(page) {
  page.touchTap(30, 145);
  assert.deepEqual(page.displaySpotCalls, [], 'the tap must not reach the menu row');
  assert.equal(page.currentSpotId, 'TENDN5', 'the displayed spot stays the same');
  assert.equal(page.activeElement, page.cards[1], 'focus moves to the picked tag card');
  assert.ok(page.cards[1].classList.contains('is-picked'));
  assert.ok(!page.cards[0].classList.contains('is-picked'));
  assert.equal(page.cards[1].tabIndex, -1);
  assert.equal(page.cards[1].title, 'Tag 1');
  assert.equal(page.scrollY, 1000, 'the page still scrolls to the card');
}

test('photo pin tap (touch order): focuses the tag card and does not switch the spot', () => {
  assertPinTapKeepsSpot(makePage(currentHandlerSource()));
});

test('the same scenario fails with the old pointerup + preventScroll:false handler', () => {
  const page = makePage(OLD_HANDLER);
  assert.throws(() => assertPinTapKeepsSpot(page), /menu row/);
  assert.deepEqual(page.displaySpotCalls, ['facility-list']);
  assert.equal(page.currentSpotId, 'EBITEN');
});

test('mouse click still picks the card; a pointerup without click (drag end) does nothing', () => {
  const drag = makePage(currentHandlerSource());
  drag.dispatch(drag.hitTest(), 'pointerup', { clientX: 30, clientY: 145, pointerType: 'touch' });
  assert.equal(drag.activeElement, null);
  assert.equal(drag.scrollY, 0);

  const mouse = makePage(currentHandlerSource());
  mouse.dispatch(mouse.hitTest(), 'pointerup', { clientX: 30, clientY: 145, pointerType: 'mouse' });
  mouse.dispatch(mouse.hitTest(), 'click', { clientX: 30, clientY: 145 });
  assert.equal(mouse.activeElement, mouse.cards[1]);
  assert.ok(mouse.cards[1].classList.contains('is-picked'));
  assert.deepEqual(mouse.displaySpotCalls, []);
});

test('pin tap ignores taps on stage buttons', () => {
  const page = makePage(currentHandlerSource());
  page.dispatch(page.hitTest(), 'click', { clientX: 30, clientY: 145, target: { closest: (s) => (s === 'button' ? {} : null) } });
  assert.equal(page.activeElement, null);
  assert.equal(page.scrollY, 0);
});
