import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const copy = require('../ask-copy.js');

test('limit messages exist in ja, en, zh, and ko', () => {
  for (const lang of ['ja', 'en', 'zh', 'ko']) {
    const shop = copy.limitMessage('SHOP_DAILY_CAP', lang);
    const globalCap = copy.limitMessage('GLOBAL_DAILY_CAP', lang);
    const session = copy.limitMessage('SESSION_CAP', lang);
    const ip = copy.limitMessage('IP_RATE_LIMIT', lang);
    assert.ok(shop.text);
    assert.notEqual(globalCap.text, shop.text);
    assert.ok(session.text);
    assert.ok(ip.text);
    assert.notEqual(shop.text, session.text);
    assert.equal(copy.line(lang, 'status_translating').length > 0, true);
    if (lang === 'ja') assert.equal(copy.line(lang, 'status_shown'), '拡張翻訳を表示中');
    else assert.equal(copy.line(lang, 'status_shown').includes('拡張翻訳を表示中'), false);
  }
  assert.equal(copy.line('zh', 'status_translating').includes('扩展'), true);
  assert.equal(copy.line('ko', 'status_shown').includes('확장'), true);
  assert.equal(copy.limitMessage('TIMEOUT', 'ja'), null);
});
