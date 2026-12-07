import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { test } from 'node:test';

const require = createRequire(import.meta.url);
const metrics = require('../metrics.js');

test('ask answer reports send text fields only and never an image', () => {
  const payload = metrics.buildAskReport({
    question: 'なぜ甘辛いのですか？',
    answer: '一般的には、タレがご飯に合うためとされています。',
    sourceLabel: '登録情報 / AI',
    spotId: 'demo-tempura-01/tendon',
    depth: 2,
    lang: 'ja',
    mode: 'direct',
    image: 'data:image/jpeg;base64,AAAASECRET',
    frame: { data: 'SECRET_IMAGE_BYTES' },
    now: '2026-12-04T00:00:00.000Z',
  });
  assert.equal(payload.kind, 'ask_answer');
  assert.equal(payload.question, 'なぜ甘辛いのですか？');
  assert.equal(payload.depth, 2);
  assert.equal(payload.lang, 'ja');
  assert.equal(payload.mode, 'direct');
  assert.equal(payload.spot_id, 'demo-tempura-01/tendon');
  assert.equal(payload.source_label, '登録情報 / AI');
  const packed = JSON.stringify(payload);
  assert.equal(packed.includes('SECRET'), false);
  assert.equal(packed.includes('base64'), false);
  assert.equal(packed.includes('inline_data'), false);
  assert.equal(Object.prototype.hasOwnProperty.call(payload, 'image'), false);
  assert.equal(Object.prototype.hasOwnProperty.call(payload, 'frame'), false);
});

test('ask reports drop a bad spot id and an image pasted into the text', () => {
  const payload = metrics.buildAskReport({
    question: 'what is this data:image/jpeg;base64,AAAA',
    answer: 'an example inline_data answer',
    sourceLabel: 'AI',
    spotId: 'not a spot',
    depth: 9,
    lang: 'zh',
    mode: 'nope',
  });
  assert.equal(payload.spot_id, undefined);
  assert.equal(payload.depth, 1);
  assert.equal(payload.lang, 'zh');
  assert.equal(payload.mode, 'direct');
  assert.equal(payload.question.includes('base64'), false);
  assert.equal(payload.answer.includes('inline_data'), false);
});
