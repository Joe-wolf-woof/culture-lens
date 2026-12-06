'use strict';

/* 出荷するパックの2つの規則。
   1. 確認済み（supervised:true）は confirmed_pack_version === そのパックの pack_version のときだけ有効。
      pack-loader は実行時にも同じ条件で判定し、満たさなければ確認済みのラベルを出さない。
   2. cultural_gap は国や地域を主語にしない（誤解されやすい点を、日本の側から説明する）。 */

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const P = require('../pack-loader.js');

const ROOT = path.join(__dirname, '..');
const PACK_DIR = path.join(ROOT, 'packs');

function packs() {
  return fs.readdirSync(PACK_DIR)
    .filter((f) => f.endsWith('.json') && f !== 'manifest.json')
    .map((f) => ({ file: f, pack: JSON.parse(fs.readFileSync(path.join(PACK_DIR, f), 'utf8')) }));
}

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

test('every pack: supervised:true only when confirmed_pack_version equals pack_version', () => {
  const all = packs();
  assert.ok(all.length >= 2);
  all.forEach(({ file, pack }) => {
    assert.equal(typeof pack.pack_version, 'number', file);
    pack.spots.forEach((spot) => {
      const sv = spot.supervision || {};
      if (sv.supervised === true) {
        assert.equal(sv.confirmed_pack_version, pack.pack_version, file + ' ' + spot.spot_id);
      } else {
        assert.equal(sv.confirmed_by == null, true, file + ' ' + spot.spot_id + ' unconfirmed has no confirmer');
      }
    });
  });
});

const stale = () => ({
  spot_id: 'x/stale', status: 'published',
  content: { en: { title: 'Stale', curiosity_hook: 'What is this?' } },
  practical: { last_confirmed_at: '2026-11-26' },
  supervision: { supervised: true, confirmed_by: 'someone', last_confirmed_at: '2026-11-20', content_version: 1, confirmed_pack_version: 5 },
});

test('pack-loader: a stale confirmation is not shown as confirmed', () => {
  const spot = stale();
  assert.equal(P.isSupervised(spot, 12), false);
  assert.equal(P.isSupervised(spot, 5), true);
  assert.equal(P.isSupervised(spot, undefined), false, 'unknown pack version is not confirmed');
  assert.equal(P.decideDisplay({ spot, lang: 'en', defaultLang: 'en', packVersion: 12 }).supervised, false);
  assert.equal(P.decideDisplay({ spot, lang: 'en', defaultLang: 'en', packVersion: 5 }).supervised, true);
  const draft = Object.assign(stale(), { status: 'draft' });
  assert.equal(P.decidePreviewDisplay({ spot: draft, lang: 'en', defaultLang: 'en', packVersion: 12 }).supervised, false);
  assert.equal(P.contentToResult(spot.content.en, spot, 12).supervised, false);
  assert.equal(P.contentToResult(spot.content.en, spot, 5).supervised, true);

  const pack = { pack_version: 12, spots: [stale()] };
  P.applySupervisionRule(pack);
  assert.equal(pack.spots[0].supervision.supervised, false);
  const ok = { pack_version: 5, spots: [stale()] };
  P.applySupervisionRule(ok);
  assert.equal(ok.spots[0].supervision.supervised, true);
});

test('pack-loader: loadFacilityPack applies the rule to network and cache packs', async () => {
  const pack = { facility_id: 'f', pack_version: 12, spots: [stale()] };
  const store = {};
  const storage = { getItem: (k) => store[k] || null, setItem: (k, v) => { store[k] = v; } };
  const net = await P.loadFacilityPack({ entry: { facility_id: 'f', pack_version: 12, pack_url: 'p.json' }, fetchJson: () => Promise.resolve(pack), storage });
  assert.equal(net.pack.spots[0].supervision.supervised, false);
  const cached = await P.loadFacilityPack({ entry: { facility_id: 'f', pack_version: 12, pack_url: 'p.json' }, fetchJson: () => Promise.reject(new Error('no')), storage });
  assert.equal(cached.source, 'cache');
  assert.equal(cached.pack.spots[0].supervision.supervised, false);
});

test('shipped packs: no spot is shown as confirmed by the loader', () => {
  packs().forEach(({ file, pack }) => {
    pack.spots.forEach((spot) => {
      const d = P.decideDisplay({ spot, lang: 'en', defaultLang: 'en', packVersion: pack.pack_version });
      const expected = !!(spot.supervision && spot.supervision.supervised === true);
      assert.equal(d.supervised, expected, file + ' ' + spot.spot_id);
    });
  });
});

test('main.js: no verified label (pictogram 12 / "Verified by the shop") for a stale confirmation', () => {
  const main = fs.readFileSync(path.join(ROOT, 'main.js'), 'utf8');
  // 出典バッジ（updateSourceBadge）を、pack-loader の結果で動かす
  const el = { innerHTML: '', classList: { toggle() {} } };
  const badge = new Function('$', 'tr', 'pict', 'escapeHtml', extractFunction(main, 'updateSourceBadge') + '\nreturn updateSourceBadge;')(
    () => el, (k) => ({ badge_supervised: 'Verified by the shop', badge_registered: 'Registered content' }[k] || k), (id) => '<i data-p="' + id + '"></i>', (t) => t);
  const spot = stale();
  badge(P.contentToResult(spot.content.en, spot, 12));
  assert.equal(el.innerHTML.includes('p-verified'), false);
  assert.equal(el.innerHTML.includes('Verified by the shop'), false);
  assert.equal(el.innerHTML, 'Registered content');
  badge(P.contentToResult(spot.content.en, spot, 5));
  assert.equal(el.innerHTML.includes('p-verified'), true);

  // 写真のバッジと確認日は spotSupervised / spotConfirmedDate を通る
  const helpers = ['packVersionOf', 'spotSupervised', 'spotConfirmedDate'].map((n) => extractFunction(main, n)).join('\n');
  const make = (currentPack) => new Function('window', 'currentPack', helpers + '\nreturn { spotSupervised, spotConfirmedDate };')(
    { CultureLensPacks: P }, currentPack);
  const atNew = make({ pack_version: 12 });
  assert.equal(atNew.spotSupervised(spot), false);
  const noPractical = Object.assign(stale(), { practical: null });
  assert.equal(atNew.spotConfirmedDate(noPractical), null, 'no supervision date for an unconfirmed spot');
  assert.equal(atNew.spotConfirmedDate(spot), '2026-11-26', 'the practical (price) date stays');
  const atOld = make({ pack_version: 5 });
  assert.equal(atOld.spotSupervised(spot), true);
  assert.equal(atOld.spotConfirmedDate(noPractical), '2026-11-20');
  assert.match(main, /const verified = spotSupervised\(currentSpot\);/);
  assert.match(main, /contentToResult\(d\.content, spot, packVersion\)/);
  assert.doesNotMatch(main, /supervision\.supervised/);
});

/* cultural_gap: 国や地域を主語にする言い回し（文頭・節頭の枠）を持たない。
   固有名詞や複合語（西洋梨、Western blot 等）は対象外にするため、文頭・句読点の直後の枠に限る。 */
const REGION_JA = '(?:海外|欧米|西洋|西欧|東洋|国外|外国|諸外国|日本|アジア|ヨーロッパ)';
const REGION_ZH = '(?:国外|海外|西方|东方|欧美|外国|日本)';
const SUBJECT_PHRASES = [
  new RegExp('(?:^|[。、！？「」\\s])' + REGION_JA + '(?:では|でも|には)'),
  /(?:^|[.!?;,:]\s+|—\s*)(?:in|outside)\s+(?:the\s+)?(?:West|East|Japan|Europe|Asia)\b/i,
  /(?:^|[.!?;,:]\s+)(?:abroad|overseas)\b/i,
  /\b(?:abroad|overseas)\s*,/i,
  new RegExp('(?:^|[。！？；，,])在' + REGION_ZH),
  new RegExp('(?:^|[。！？；，,])' + REGION_ZH + '[，,]'),
  /(?:^|[.!?,]\s*)(?:서양|동양|해외|외국|일본|유럽)에서(?:는|도)?/,
];
const hasRegionSubject = (text) => SUBJECT_PHRASES.some((re) => re.test(text));

test('the subject-phrase check catches region frames and spares compounds', () => {
  [
    '海外では、ものを言う。', '欧米では違う。', '西洋では違う。', '国外では違う。', '外国では違う。', '日本では日常食。',
    'In the West, it differs.', 'In the East it differs.', 'In Japan, a bowl is daily food.', "Outside Japan a 'set' means x.",
    'Abroad, it differs.', 'It is a dish. Overseas it differs.', 'It is cheap; abroad, it is not.',
    '在国外，这不同。', '在海外也有。', '在西方是这样。', '在日本，盖饭是日常。', '서양에서는 다르다.',
  ].forEach((s) => assert.equal(hasRegionSubject(s), true, s));
  [
    '西洋梨のタルトは甘い。', 'A Western blot is a lab method.', 'It is popular in Japan for lunch.',
    'The West Coast roll is named after a coast.', '西方快餐店的招牌。', '서양배로 만든다.',
    '「セット」と聞くと割引の組み合わせを思い浮かべるかもしれませんが、定食は汁物と漬物まで含めて、一つの食事として組み立てたものです。',
  ].forEach((s) => assert.equal(hasRegionSubject(s), false, s));
});

test('shipped packs: no cultural_gap (any language) puts a country or region as the subject', () => {
  let checked = 0;
  packs().forEach(({ file, pack }) => {
    pack.spots.forEach((spot) => {
      Object.entries(spot.content || {}).forEach(([lang, c]) => {
        if (!c || !c.cultural_gap) return;
        checked++;
        assert.equal(hasRegionSubject(c.cultural_gap), false, file + ' ' + spot.spot_id + ' ' + lang + ': ' + c.cultural_gap);
        if (lang === 'ja') assert.doesNotMatch(c.cultural_gap, /[A-Za-z]{3,}/, 'no English left in ja: ' + spot.spot_id);
      });
      const ja = (spot.content || {}).ja;
      if (ja) (ja.tags || []).forEach((t) => assert.doesNotMatch(t.why_it_matters || '', /comfort food/, spot.spot_id));
    });
  });
  assert.ok(checked >= 7, 'checked ' + checked);
});

test('EBTST7 ja cultural_gap is the approved wording', () => {
  const demo = packs().find((p) => p.file === 'demo-tempura-01.json').pack;
  const spot = demo.spots.find((s) => s.qr_code === 'EBTST7');
  assert.equal(spot.content.ja.cultural_gap,
    '「セット」と聞くと割引の組み合わせを思い浮かべるかもしれませんが、定食は汁物と漬物まで含めて、一つの食事として組み立てたものです。');
});
