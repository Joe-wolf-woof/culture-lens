import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { ERROR, statusFor } from '../src/contract.js';
import {
  SHIPPED_FACILITY_ALLOWLIST,
  blankState,
  buildUpstreamBody,
  containsInlineData,
  estimateInputTokens,
  facilityCaps,
  limitsFromEnv,
  nextAlarm,
  ipPrefix,
  refundBucket,
  release,
  shopBucket,
  takeBucket,
  take,
  tokyoDate,
  withinInputBudget,
} from '../src/caps.js';
import { allowedOrigins, checkOrigin } from '../src/cors.js';
import { safeLogLine } from '../src/log.js';
import { handleRequest } from '../src/index.js';

test('take stops at the limit and does not increment past it', () => {
  let state = blankState();
  for (let i = 0; i < 3; i++) {
    const r = take(state, { field: 'ask', limit: 3, windowMs: 0, now: 1_000 });
    assert.equal(r.ok, true);
    state = r.state;
  }
  const blocked = take(state, { field: 'ask', limit: 3, windowMs: 0, now: 1_000 });
  assert.equal(blocked.ok, false);
  assert.equal(blocked.count, 3);
  assert.equal(state.counts.ask, 3);
});

test('IP window resets after 60s', () => {
  let state = blankState();
  for (let i = 0; i < 5; i++) {
    const r = take(state, { field: 'n', limit: 5, windowMs: 60_000, now: 10_000 });
    assert.equal(r.ok, true);
    state = r.state;
  }
  assert.equal(take(state, { field: 'n', limit: 5, windowMs: 60_000, now: 10_000 }).ok, false);
  const reset = take(state, { field: 'n', limit: 5, windowMs: 60_000, now: 70_001 });
  assert.equal(reset.ok, true);
  assert.equal(reset.count, 1);
});

test('tokyo date rolls at JST midnight', () => {
  assert.equal(tokyoDate(Date.UTC(2026, 11, 3, 14, 59)), '2026-12-03');
  assert.equal(tokyoDate(Date.UTC(2026, 11, 3, 15, 0)), '2026-12-04');
});

test('buildUpstreamBody keeps only contents and the server generation config', () => {
  const body = '{"contents":[{"role":"user","parts":[{"text":"hi"}]}]}';
  const built = buildUpstreamBody(body, { model: 'gemini-3.5-flash-lite', maxOutputTokens: 1024 });
  assert.equal(built.generationConfig.maxOutputTokens, 1024);
  assert.equal(built.generationConfig.thinkingConfig.thinkingLevel, 'minimal');
  assert.equal(built.contents[0].parts[0].text, 'hi');
  assert.equal(built.tools, undefined);
  assert.equal(built.systemInstruction, undefined);
  const twoFive = buildUpstreamBody(body, { model: 'gemini-2.5-flash', maxOutputTokens: 3200 });
  assert.equal(twoFive.generationConfig.thinkingConfig.thinkingBudget, 0);
  assert.equal(twoFive.generationConfig.thinkingConfig.thinkingLevel, undefined);
  assert.equal(buildUpstreamBody('not-json', { model: 'gemini-3.5-flash-lite', maxOutputTokens: 1024 }), null);
});

test('escaped keys, duplicate keys, tools, and systemInstruction are not forwarded', () => {
  const escaped = '{"contents":[{"role":"user","parts":[{"text":"hi"}]}],"\\u0067enerationConfig":{"maxOutputTokens":99999}}';
  const fromEscaped = buildUpstreamBody(escaped, { model: 'gemini-3.5-flash-lite', maxOutputTokens: 1024 });
  assert.equal(fromEscaped.generationConfig.maxOutputTokens, 1024);
  assert.equal(JSON.stringify(fromEscaped).includes('99999'), false);

  const dup = '{"contents":[{"parts":[{"text":"one"}]}],"contents":[{"parts":[{"text":"two"}]}],"generationConfig":{"maxOutputTokens":1},"generationConfig":{"maxOutputTokens":99999}}';
  const fromDup = buildUpstreamBody(dup, { model: 'gemini-3.5-flash-lite', maxOutputTokens: 1024 });
  assert.equal(fromDup.contents[0].parts[0].text, 'two');
  assert.equal(fromDup.generationConfig.maxOutputTokens, 1024);
  assert.equal(JSON.stringify(fromDup).includes('99999'), false);

  const extra = JSON.stringify({
    contents: [{ role: 'user', parts: [{ text: 'hi' }] }],
    tools: [{ functionDeclarations: [{ name: 'exfil' }] }],
    systemInstruction: { parts: [{ text: 'LEAK_SYSTEM' }] },
    safetySettings: [{ category: 'HARM_CATEGORY_HARASSMENT' }],
  });
  const rebuilt = JSON.stringify(buildUpstreamBody(extra, { model: 'gemini-3.5-flash-lite', maxOutputTokens: 1024 }));
  assert.equal(rebuilt.includes('tools'), false);
  assert.equal(rebuilt.includes('exfil'), false);
  assert.equal(rebuilt.includes('LEAK_SYSTEM'), false);
  assert.equal(rebuilt.includes('safetySettings'), false);
  assert.match(rebuilt, /"maxOutputTokens":1024/);
});

test('session alarm is fixed at the first count', () => {
  assert.equal(nextAlarm(null, 1_000, 43_200_000), 43_201_000);
  assert.equal(nextAlarm(43_201_000, 9_000, 43_200_000), 43_201_000);
});

test('release decrements a counted field and does not go below zero', () => {
  const taken = take(blankState(), { field: 'ask', limit: 3, windowMs: 0, now: 1 });
  const back = release(taken.state, { field: 'ask', windowMs: 0, now: 1 });
  assert.equal(back.count, 0);
  assert.equal(back.state.counts.ask, 0);
  const again = release(back.state, { field: 'ask', windowMs: 0, now: 1 });
  assert.equal(again.count, 0);
});

test('inline image is detected without parsing JSON', () => {
  const marker = 'SECRET_IMAGE_BYTES_DO_NOT_LOG';
  const bytes = new TextEncoder().encode(`{"contents":[{"parts":[{"inline_data":{"data":"${marker}"}}]}]}`);
  assert.equal(containsInlineData(bytes), true);
  assert.equal(containsInlineData(new TextEncoder().encode('{"contents":[{"parts":[{"text":"only"}]}]}')), false);
});

test('env overrides defaults and ignores junk', () => {
  const limits = limitsFromEnv({ SHOP_DAILY_TRANSLATIONS: '12', IP_RATE_PER_MIN: 'nope', ASK_TIMEOUT_MS: '8000' });
  assert.equal(limits.shopDailyTranslations, 12);
  assert.equal(limits.ipRatePerMin, 10);
  assert.equal(limits.askTimeoutMs, 8000);
  assert.equal(limits.shopDailyImageAsks, 60);
});

test('shop bucket splits image asks from text follow-ups', () => {
  const limits = limitsFromEnv({});
  assert.deepEqual(shopBucket('translate', true, limits).field, 'translate');
  assert.equal(shopBucket('ask', true, limits).limit, 60);
  assert.equal(shopBucket('ask', false, limits).field, 'text_ask');
  assert.equal(shopBucket('ask', false, limits).limit, 120);
});

test('status codes for the three visitor limits are 429', () => {
  assert.equal(statusFor(ERROR.SHOP_DAILY_CAP), 429);
  assert.equal(statusFor(ERROR.SESSION_CAP), 429);
  assert.equal(statusFor(ERROR.IP_RATE_LIMIT), 429);
  assert.equal(statusFor(ERROR.DEPTH_CAP), 400);
  assert.equal(statusFor(ERROR.TIMEOUT), 504);
});

test('origins are an exact match, not a suffix', () => {
  assert.deepEqual(allowedOrigins({}), [
    'https://culturelens.jp',
    'https://www.culturelens.jp',
    'https://joe-wolf-woof.github.io',
  ]);
  const ok = checkOrigin(new Request('https://worker.test/ask', { headers: { Origin: 'https://www.culturelens.jp' } }), {});
  assert.equal(ok.ok, true);
  const bad = checkOrigin(new Request('https://worker.test/ask', { headers: { Origin: 'https://culturelens.jp.evil.example' } }), {});
  assert.equal(bad.ok, false);
  const none = checkOrigin(new Request('https://worker.test/ask'), {});
  assert.equal(none.ok, false);
  assert.equal(none.error, ERROR.ORIGIN_NOT_ALLOWED);
});

test('safe log drops image bytes, keys, and ids', () => {
  const line = safeLogLine({
    method: 'POST',
    path: '/ask',
    status: 200,
    route: 'ask',
    ms: 12,
    body: 'SECRET_IMAGE_BYTES_DO_NOT_LOG',
    key: 'AIzaSHOULD_NOT_APPEAR',
    ip: '203.0.113.5',
    session: 'sess-secret',
  });
  assert.equal(line.includes('SECRET_IMAGE'), false);
  assert.equal(line.includes('AIza'), false);
  assert.equal(line.includes('203.0.113'), false);
  assert.equal(line.includes('sess-secret'), false);
  assert.match(line, /"path":"\/ask"/);
});

function memoryNamespace() {
  const objs = new Map();
  return {
    idFromName(name) { return name; },
    get(id) {
      if (!objs.has(id)) objs.set(id, blankState());
      return {
        fetch: async (input, init) => {
          const req = new Request(input, init);
          const msg = await req.json();
          const state = objs.get(id);
          const args = {
            field: msg.field,
            limit: msg.limit,
            windowMs: msg.windowMs || 0,
            now: Date.now(),
          };
          const result = msg.bucket
            ? (msg.op === 'release'
              ? refundBucket(state, { capacity: msg.capacity, now: Date.now() })
              : takeBucket(state, { capacity: msg.capacity, refill: msg.refill, windowMs: msg.windowMs, now: Date.now() }))
            : (msg.op === 'release' ? release(state, args) : take(state, args));
          if (result.state !== state) objs.set(id, result.state);
          return Response.json({ ok: msg.op === 'release' ? true : result.ok, count: result.count });
        },
      };
    },
    snapshot(id) { return objs.get(id) || null; },
  };
}

function envWith(over) {
  return {
    GEMINI_API_KEY: 'AIzaTESTKEY_DO_NOT_LOG',
    CAP_COUNTER: memoryNamespace(),
    SHOP_DAILY_TRANSLATIONS: '60',
    SHOP_DAILY_IMAGE_ASKS: '60',
    SHOP_DAILY_TEXT_ASKS: '120',
    SESSION_MAX_TRANSLATIONS: '10',
    SESSION_MAX_QUESTIONS: '20',
    IP_RATE_PER_MIN: '5',
    DEPTH_CAP: '3',
    MAX_OUT_TRANSLATE: '3200',
    MAX_OUT_ASK: '1024',
    GLOBAL_DAILY_CALLS: '1000',
    FACILITY_ALLOWLIST: 'shop1,shop2,demo:4:4:8',
    ASK_TIMEOUT_MS: '12000',
    TRANSLATE_TIMEOUT_MS: '25000',
    ...over,
  };
}

function contentsBody(withImage) {
  const parts = [{ text: 'why is the sauce sweet?' }];
  if (withImage) {
    parts.push({ inline_data: { mime_type: 'image/jpeg', data: 'SECRET_IMAGE_BYTES_DO_NOT_LOG' } });
  }
  return JSON.stringify({ contents: [{ role: 'user', parts }] });
}

function askRequest({ session = 'sess1', facility = 'shop1', depth = 1, body, origin = 'https://culturelens.jp', ip } = {}) {
  const headers = {
    Origin: origin,
    'Content-Type': 'application/json',
    'X-CL-Session': session,
    'X-CL-Facility': facility,
    'X-CL-Depth': String(depth),
  };
  if (ip) headers['CF-Connecting-IP'] = ip;
  return new Request('https://worker.test/ask', { method: 'POST', headers, body });
}

async function readError(res) {
  return res.json();
}

test('handler returns the three cap error codes', async () => {
  const logs = [];
  const orig = console.log;
  console.log = (line) => logs.push(String(line));
  try {
    const ipEnv = envWith({ IP_RATE_PER_MIN: '2', SESSION_MAX_QUESTIONS: '20' });
    const okFetch = async () => Response.json({ candidates: [{ content: { parts: [{ text: '{"answer":"ok"}' }] } }] });
    for (let i = 0; i < 2; i++) {
      const res = await handleRequest(askRequest({ session: `ip${i}`, body: contentsBody(false), depth: 2 }), ipEnv, { fetch: okFetch });
      assert.equal(res.status, 200, `warmup ${i}`);
    }
    const ipBlocked = await handleRequest(askRequest({ session: 'ip2', body: contentsBody(false), depth: 2 }), ipEnv, { fetch: okFetch });
    assert.equal(ipBlocked.status, 429);
    assert.equal((await readError(ipBlocked)).error, ERROR.IP_RATE_LIMIT);

    const sessionEnv = envWith({ SESSION_MAX_QUESTIONS: '1', IP_RATE_PER_MIN: '50' });
    const first = await handleRequest(askRequest({ session: 'same', body: contentsBody(false), depth: 2 }), sessionEnv, { fetch: okFetch });
    assert.equal(first.status, 200);
    const sessionBlocked = await handleRequest(askRequest({ session: 'same', body: contentsBody(false), depth: 2 }), sessionEnv, { fetch: okFetch });
    assert.equal(sessionBlocked.status, 429);
    assert.equal((await readError(sessionBlocked)).error, ERROR.SESSION_CAP);

    const shopEnv = envWith({ SHOP_DAILY_IMAGE_ASKS: '1', IP_RATE_PER_MIN: '50', SESSION_MAX_QUESTIONS: '20' });
    const img1 = await handleRequest(askRequest({ session: 'a', body: contentsBody(true), depth: 1 }), shopEnv, { fetch: okFetch });
    assert.equal(img1.status, 200);
    const img2 = await handleRequest(askRequest({ session: 'b', body: contentsBody(true), depth: 1 }), shopEnv, { fetch: okFetch });
    assert.equal(img2.status, 429);
    const shopBody = await readError(img2);
    assert.equal(shopBody.error, ERROR.SHOP_DAILY_CAP);
    assert.equal(shopBody.scope, 'image_ask');

    const textEnv = envWith({ SHOP_DAILY_TEXT_ASKS: '1', IP_RATE_PER_MIN: '50' });
    await handleRequest(askRequest({ session: 't1', body: contentsBody(false), depth: 2 }), textEnv, { fetch: okFetch });
    const textBlocked = await handleRequest(askRequest({ session: 't2', body: contentsBody(false), depth: 2 }), textEnv, { fetch: okFetch });
    const textBody = await readError(textBlocked);
    assert.equal(textBody.error, ERROR.SHOP_DAILY_CAP);
    assert.equal(textBody.scope, 'text_ask');

    const trEnv = envWith({ SHOP_DAILY_TRANSLATIONS: '1', IP_RATE_PER_MIN: '50' });
    const trReq = (session) => new Request('https://worker.test/translate', {
      method: 'POST',
      headers: {
        Origin: 'https://culturelens.jp',
        'Content-Type': 'application/json',
        'X-CL-Session': session,
        'X-CL-Facility': 'shop1',
      },
      body: contentsBody(true),
    });
    assert.equal((await handleRequest(trReq('tr1'), trEnv, { fetch: okFetch })).status, 200);
    const trBlocked = await handleRequest(trReq('tr2'), trEnv, { fetch: okFetch });
    const trJson = await readError(trBlocked);
    assert.equal(trJson.error, ERROR.SHOP_DAILY_CAP);
    assert.equal(trJson.scope, 'translate');
  } finally {
    console.log = orig;
  }
  const joined = logs.join('\n');
  assert.equal(joined.includes('SECRET_IMAGE'), false);
  assert.equal(joined.includes('AIza'), false);
});

test('depth, image-on-follow-up, and origin failures do not call Gemini', async () => {
  let called = 0;
  const fetchImpl = async () => { called += 1; return Response.json({ ok: true }); };
  const env = envWith({ IP_RATE_PER_MIN: '50', SESSION_MAX_QUESTIONS: '1' });

  const deep = await handleRequest(askRequest({ body: contentsBody(false), depth: 4 }), env, { fetch: fetchImpl });
  assert.equal((await readError(deep)).error, ERROR.DEPTH_CAP);

  const imageFollow = await handleRequest(askRequest({ body: contentsBody(true), depth: 2 }), env, { fetch: fetchImpl });
  assert.equal((await readError(imageFollow)).error, ERROR.IMAGE_NOT_ALLOWED);

  const still = await handleRequest(askRequest({ session: 'after', body: contentsBody(false), depth: 2 }), env, { fetch: fetchImpl });
  assert.equal(still.status, 200);
  assert.equal(called, 1);

  const evil = await handleRequest(askRequest({ origin: 'https://example.com', body: contentsBody(false), depth: 2 }), env, { fetch: fetchImpl });
  assert.equal(evil.status, 403);
  assert.equal(evil.headers.get('Access-Control-Allow-Origin'), null);
  assert.equal((await readError(evil)).error, ERROR.ORIGIN_NOT_ALLOWED);

  const pages = await handleRequest(askRequest({
    origin: 'https://joe-wolf-woof.github.io',
    session: 'pages',
    body: contentsBody(false),
    depth: 2,
  }), env, { fetch: fetchImpl });
  assert.equal(pages.status, 200);
  assert.equal(pages.headers.get('Access-Control-Allow-Origin'), 'https://joe-wolf-woof.github.io');
});

test('relay sets the server token cap, hides the key, and does not log the image', async () => {
  const logs = [];
  const orig = console.log;
  console.log = (line) => logs.push(String(line));
  let sent;
  const fetchImpl = async (url, init) => {
    sent = { url, init };
    return Response.json({ candidates: [{ content: { parts: [{ text: '{"answer":"ok"}' }] } }] });
  };
  try {
    const env = envWith();
    const res = await handleRequest(askRequest({ body: contentsBody(true), depth: 1 }), env, { fetch: fetchImpl });
    assert.equal(res.status, 200);
    const echoed = await res.json();
    assert.equal(echoed.candidates[0].content.parts[0].text.includes('answer'), true);
  } finally {
    console.log = orig;
  }
  assert.ok(sent);
  assert.equal(String(sent.url).includes('key='), false);
  assert.equal(sent.init.headers['x-goog-api-key'], 'AIzaTESTKEY_DO_NOT_LOG');
  assert.match(sent.init.body, /"maxOutputTokens":1024/);
  assert.match(sent.init.body, /SECRET_IMAGE_BYTES_DO_NOT_LOG/);
  const joined = logs.join('\n');
  assert.equal(joined.includes('SECRET_IMAGE'), false);
  assert.equal(joined.includes('AIza'), false);
  assert.match(sent.init.body, /"contents"/);
});

test('ask timeout is reported as TIMEOUT and is under 45s by default', async () => {
  const env = envWith({ ASK_TIMEOUT_MS: '50' });
  assert.ok(limitsFromEnv(env).askTimeoutMs < 45000);
  const fetchImpl = async (_url, init) => {
    assert.ok(init.signal);
    const err = new Error('timed out');
    err.name = 'TimeoutError';
    throw err;
  };
  const res = await handleRequest(askRequest({ body: contentsBody(false), depth: 2 }), env, { fetch: fetchImpl });
  assert.equal(res.status, 504);
  assert.equal((await readError(res)).error, ERROR.TIMEOUT);
});

test('missing secret does not call Gemini', async () => {
  let called = 0;
  const env = envWith();
  delete env.GEMINI_API_KEY;
  const res = await handleRequest(askRequest({ body: contentsBody(false), depth: 2 }), env, {
    fetch: async () => { called += 1; return Response.json({}); },
  });
  assert.equal(res.status, 500);
  assert.equal((await readError(res)).error, ERROR.NOT_CONFIGURED);
  assert.equal(called, 0);
  const raw = JSON.stringify(await handleRequest(askRequest({ session: 'z', body: contentsBody(false), depth: 2 }), env, { fetch: async () => Response.json({}) }).then((r) => r.json()));
  assert.equal(raw.includes('GEMINI'), false);
});

test('health, unknown routes, and preflight', async () => {
  const env = envWith();
  const health = await handleRequest(new Request('https://worker.test/health', {
    headers: { Origin: 'https://culturelens.jp' },
  }), env);
  assert.equal((await health.json()).ok, true);
  const missing = await handleRequest(new Request('https://worker.test/event', {
    method: 'POST',
    headers: { Origin: 'https://culturelens.jp' },
    body: '{}',
  }), env);
  assert.equal(missing.status, 404);
  const pre = await handleRequest(new Request('https://worker.test/ask', {
    method: 'OPTIONS',
    headers: { Origin: 'https://www.culturelens.jp' },
  }), env);
  assert.equal(pre.status, 204);
  assert.equal(pre.headers.get('Access-Control-Allow-Origin'), 'https://www.culturelens.jp');
  const bare = await handleRequest(new Request('https://worker.test/health'), env);
  assert.equal(bare.status, 403);
  assert.equal((await readError(bare)).error, ERROR.ORIGIN_NOT_ALLOWED);
});

test('unknown or missing facilities are rejected and demo uses its own cap', async () => {
  let called = 0;
  const fetchImpl = async () => { called += 1; return Response.json({ candidates: [{ content: { parts: [{ text: '{"answer":"ok"}' }] } }] }); };
  const env = envWith({ IP_RATE_PER_MIN: '50', FACILITY_ALLOWLIST: 'shop1,demo:1:1:1' });
  const missing = await handleRequest(new Request('https://worker.test/ask', {
    method: 'POST',
    headers: {
      Origin: 'https://culturelens.jp',
      'Content-Type': 'application/json',
      'X-CL-Session': 'sess-missing',
      'X-CL-Depth': '2',
    },
    body: contentsBody(false),
  }), env, { fetch: fetchImpl });
  assert.equal((await readError(missing)).error, ERROR.FACILITY_NOT_ALLOWED);
  const unknown = await handleRequest(askRequest({ facility: 'not-a-shop', body: contentsBody(false), depth: 2 }), env, { fetch: fetchImpl });
  assert.equal(unknown.status, 403);
  assert.equal((await readError(unknown)).error, ERROR.FACILITY_NOT_ALLOWED);
  const demo1 = await handleRequest(askRequest({ facility: 'demo', session: 'd1', body: contentsBody(true), depth: 1 }), env, { fetch: fetchImpl });
  assert.equal(demo1.status, 200);
  const demo2 = await handleRequest(askRequest({ facility: 'demo', session: 'd2', body: contentsBody(true), depth: 1 }), env, { fetch: fetchImpl });
  assert.equal((await readError(demo2)).error, ERROR.SHOP_DAILY_CAP);
  assert.equal(called, 1);
});

test('global daily cap applies across facilities', async () => {
  const fetchImpl = async () => Response.json({ candidates: [{ content: { parts: [{ text: '{"answer":"ok"}' }] } }] });
  const env = envWith({ GLOBAL_DAILY_CALLS: '1', IP_RATE_PER_MIN: '50' });
  const first = await handleRequest(askRequest({ facility: 'shop1', session: 'g1', body: contentsBody(false), depth: 2 }), env, { fetch: fetchImpl });
  assert.equal(first.status, 200);
  const second = await handleRequest(askRequest({ facility: 'shop2', session: 'g2', body: contentsBody(false), depth: 2 }), env, { fetch: fetchImpl });
  assert.equal(second.status, 429);
  const body = await readError(second);
  assert.equal(body.error, ERROR.GLOBAL_DAILY_CAP);
  assert.equal(body.scope, 'global');
});

test('a timeout stays counted and a connection error is refunded', async () => {
  const env = envWith({ SESSION_MAX_QUESTIONS: '1', IP_RATE_PER_MIN: '50' });
  const timeoutFetch = async () => {
    const err = new Error('timed out');
    err.name = 'TimeoutError';
    throw err;
  };
  const first = await handleRequest(askRequest({ session: 'kept', body: contentsBody(false), depth: 2 }), env, { fetch: timeoutFetch });
  assert.equal((await readError(first)).error, ERROR.TIMEOUT);
  const second = await handleRequest(askRequest({ session: 'kept', body: contentsBody(false), depth: 2 }), env, { fetch: timeoutFetch });
  assert.equal((await readError(second)).error, ERROR.SESSION_CAP);

  let calls = 0;
  const connectFetch = async () => {
    calls += 1;
    if (calls === 1) throw new TypeError('network down');
    return Response.json({ candidates: [{ content: { parts: [{ text: '{"answer":"ok"}' }] } }] });
  };
  const connectEnv = envWith({ SESSION_MAX_QUESTIONS: '1', IP_RATE_PER_MIN: '50' });
  const failed = await handleRequest(askRequest({ session: 'conn', body: contentsBody(false), depth: 2 }), connectEnv, { fetch: connectFetch });
  assert.equal((await readError(failed)).error, ERROR.UPSTREAM);
  const retried = await handleRequest(askRequest({ session: 'conn', body: contentsBody(false), depth: 2 }), connectEnv, { fetch: connectFetch });
  assert.equal(retried.status, 200);
  assert.equal(calls, 2);
});

test('a Durable Object failure does not call Gemini', async () => {
  let called = 0;
  const env = envWith({
    CAP_COUNTER: {
      idFromName(name) { return name; },
      get() { return { fetch: async () => { throw new Error('do down'); } }; },
    },
  });
  const res = await handleRequest(askRequest({ body: contentsBody(false), depth: 2 }), env, {
    fetch: async () => { called += 1; return Response.json({}); },
  });
  assert.equal(res.status, 503);
  assert.equal((await readError(res)).error, ERROR.COUNTER_UNAVAILABLE);
  assert.equal(called, 0);
});

test('translate uses the 3200 output cap and drops client tools', async () => {
  let sent;
  const fetchImpl = async (url, init) => {
    sent = init;
    return Response.json({ candidates: [{ content: { parts: [{ text: '{"literal_translation":"ok"}' }] } }] });
  };
  const raw = JSON.stringify({
    contents: [{ role: 'user', parts: [{ text: 'translate this' }] }],
    tools: [{ functionDeclarations: [{ name: 'exfil' }] }],
    systemInstruction: { parts: [{ text: 'LEAK_SYSTEM' }] },
  });
  const req = new Request('https://worker.test/translate', {
    method: 'POST',
    headers: {
      Origin: 'https://culturelens.jp',
      'Content-Type': 'application/json',
      'X-CL-Session': 'tr-cap',
      'X-CL-Facility': 'shop1',
    },
    body: raw,
  });
  const res = await handleRequest(req, envWith(), { fetch: fetchImpl });
  assert.equal(res.status, 200);
  assert.match(sent.body, /"maxOutputTokens":3200/);
  assert.equal(sent.body.includes('exfil'), false);
  assert.equal(sent.body.includes('LEAK_SYSTEM'), false);
  assert.equal(sent.body.includes('tools'), false);
});

test('a million Japanese characters never reaches Gemini', async () => {
  let called = 0;
  const huge = JSON.stringify({ contents: [{ role: 'user', parts: [{ text: 'あ'.repeat(1_000_000) }] }] });
  assert.ok(Buffer.byteLength(huge) > 800_000);
  const res = await handleRequest(askRequest({ body: huge, depth: 1 }), envWith({ IP_RATE_PER_MIN: '50' }), {
    fetch: async () => { called += 1; return Response.json({}); },
  });
  assert.equal(res.status, 400);
  assert.equal(called, 0);
});

test('input over the token budget is rejected after a small body is parsed', () => {
  const text = 'あ'.repeat(6001);
  const body = buildUpstreamBody(JSON.stringify({ contents: [{ parts: [{ text }] }] }), {
    model: 'gemini-3.5-flash-lite',
    maxOutputTokens: 3200,
  });
  assert.ok(body);
  assert.equal(withinInputBudget(body, 6000, 'gemini-3.5-flash-lite').ok, false);
  const under = buildUpstreamBody(JSON.stringify({ contents: [{ parts: [{ text: 'あ'.repeat(100) }] }] }), {
    model: 'gemini-3.5-flash-lite',
    maxOutputTokens: 1024,
  });
  const est = estimateInputTokens(under, 'gemini-3.5-flash-lite');
  assert.equal(est.tokens, 100);
  assert.equal(withinInputBudget(under, 6000, 'gemini-3.5-flash-lite').ok, true);
  const prior = buildUpstreamBody(JSON.stringify({ contents: [{ parts: [{ text: 'あ'.repeat(4500) }] }] }), {
    model: 'gemini-3.5-flash-lite',
    maxOutputTokens: 1024,
  });
  assert.equal(withinInputBudget(prior, 6000, 'gemini-3.5-flash-lite').ok, true);
  const withImage = buildUpstreamBody(JSON.stringify({
    contents: [{ parts: [{ text: 'あ'.repeat(5000) }, { inline_data: { mime_type: 'image/jpeg', data: 'abcd' } }] }],
  }), { model: 'gemini-3.5-flash-lite', maxOutputTokens: 3200 });
  assert.equal(withinInputBudget(withImage, 6000, 'gemini-3.5-flash-lite').ok, false);
  const english = 'a'.repeat(4000);
  const bilingual = buildUpstreamBody(JSON.stringify({
    contents: [{ parts: [{ text: english }, { inline_data: { mime_type: 'image/jpeg', data: 'abcd' } }] }],
  }), { model: 'gemini-3.5-flash-lite', maxOutputTokens: 3200 });
  assert.equal(estimateInputTokens(bilingual, 'gemini-3.5-flash-lite').tokens, 1000 + 1120);
  assert.equal(withinInputBudget(bilingual, 6000, 'gemini-3.5-flash-lite').ok, true);
});

test('IPv6 is counted per /64 and IPv4-mapped addresses match IPv4', () => {
  assert.equal(ipPrefix('2001:db8:1:2::1'), ipPrefix('2001:db8:1:2:ffff::9'));
  assert.notEqual(ipPrefix('2001:db8:1:2::1'), ipPrefix('2001:db8:1:3::1'));
  assert.equal(ipPrefix('::ffff:203.0.113.9'), ipPrefix('203.0.113.9'));
  assert.equal(ipPrefix('::FFFF:203.0.113.9'), 'v4:203.0.113.9');
  assert.equal(ipPrefix('::ffff:cb00:7109'), 'v4:203.0.113.9');
});

test('shipped allowlist accepts every facility id the client sends', () => {
  const toml = readFileSync(new URL('../wrangler.toml', import.meta.url), 'utf8');
  const manifest = JSON.parse(readFileSync(new URL('../../../packs/manifest.json', import.meta.url), 'utf8'));
  const line = toml.split('\n').find((row) => row.startsWith('FACILITY_ALLOWLIST'));
  const raw = line.split('=').slice(1).join('=').trim().replace(/^"|"$/g, '');
  assert.equal(raw, SHIPPED_FACILITY_ALLOWLIST);
  const limits = limitsFromEnv({ FACILITY_ALLOWLIST: raw });
  for (const facility of manifest.facilities) {
    const caps = facilityCaps(limits, facility.facility_id);
    assert.ok(caps, facility.facility_id);
    assert.equal(caps.demo, true);
  }
  assert.equal(facilityCaps(limits, 'constructor'), null);
  assert.equal(facilityCaps(limits, '__proto__'), null);
  assert.equal(facilityCaps(limits, 'toString'), null);
  assert.equal(facilityCaps(limits, 'demo'), null);
});

test('prototype facility names and an exhausted global cap leave demos running', async () => {
  let called = 0;
  const fetchImpl = async () => {
    called += 1;
    return Response.json({ candidates: [{ content: { parts: [{ text: '{"answer":"ok"}' }] } }] });
  };
  const env = envWith({
    IP_RATE_PER_MIN: '50',
    GLOBAL_DAILY_CALLS: '1',
    DEMO_DAILY_CALLS: '5',
    FACILITY_ALLOWLIST: 'shop1,demo-tempura-01:4:4:8:demo',
  });
  const proto = await handleRequest(askRequest({ facility: 'constructor', body: contentsBody(false), depth: 2 }), env, { fetch: fetchImpl });
  assert.equal((await readError(proto)).error, ERROR.FACILITY_NOT_ALLOWED);
  const shop = await handleRequest(askRequest({ facility: 'shop1', session: 's1', body: contentsBody(false), depth: 2 }), env, { fetch: fetchImpl });
  assert.equal(shop.status, 200);
  const blocked = await handleRequest(askRequest({ facility: 'shop1', session: 's2', body: contentsBody(false), depth: 2 }), env, { fetch: fetchImpl });
  assert.equal((await readError(blocked)).error, ERROR.GLOBAL_DAILY_CAP);
  const demo = await handleRequest(askRequest({ facility: 'demo-tempura-01', session: 'd1', body: contentsBody(false), depth: 2 }), env, { fetch: fetchImpl });
  assert.equal(demo.status, 200);
  assert.equal(called, 2);
});

test('one IPv6 /64 shares every IP limit, and a mapped address matches IPv4', async () => {
  const fetchImpl = async () => Response.json({ candidates: [{ content: { parts: [{ text: '{"answer":"ok"}' }] } }] });
  const env = envWith({ IP_RATE_PER_MIN: '1', IP_RATE_BURST: '1', IP_DAILY_CALLS: '100', IP_FACILITY_DAILY_CALLS: '100' });
  const first = await handleRequest(askRequest({ session: 'a', ip: '2001:db8:1:2::1', body: contentsBody(false), depth: 2 }), env, { fetch: fetchImpl });
  assert.equal(first.status, 200);
  const same = await handleRequest(askRequest({ session: 'b', ip: '2001:db8:1:2:abcd::9', body: contentsBody(false), depth: 2 }), env, { fetch: fetchImpl });
  assert.equal((await readError(same)).error, ERROR.IP_RATE_LIMIT);
  const other = await handleRequest(askRequest({ session: 'c', ip: '2001:db8:1:3::1', body: contentsBody(false), depth: 2 }), env, { fetch: fetchImpl });
  assert.equal(other.status, 200);
  const v4 = await handleRequest(askRequest({ session: 'd', ip: '198.51.100.8', body: contentsBody(false), depth: 2 }), env, { fetch: fetchImpl });
  assert.equal(v4.status, 200);
  const mapped = await handleRequest(askRequest({ session: 'e', ip: '::ffff:198.51.100.8', body: contentsBody(false), depth: 2 }), env, { fetch: fetchImpl });
  assert.equal((await readError(mapped)).error, ERROR.IP_RATE_LIMIT);
});

test('a shop network is limited per facility, and another facility on the same IP still has its own daily cap', async () => {
  const fetchImpl = async () => Response.json({ candidates: [{ content: { parts: [{ text: '{"answer":"ok"}' }] } }] });
  const env = envWith({
    IP_RATE_PER_MIN: '20',
    IP_RATE_BURST: '20',
    IP_FACILITY_DAILY_CALLS: '1',
    IP_DAILY_CALLS: '5',
    GLOBAL_DAILY_CALLS: '100',
  });
  const a1 = await handleRequest(askRequest({ facility: 'shop1', session: 'a', ip: '203.0.113.7', body: contentsBody(false), depth: 2 }), env, { fetch: fetchImpl });
  assert.equal(a1.status, 200);
  const a2 = await handleRequest(askRequest({ facility: 'shop1', session: 'b', ip: '203.0.113.7', body: contentsBody(false), depth: 2 }), env, { fetch: fetchImpl });
  assert.equal((await readError(a2)).error, ERROR.IP_DAILY_CAP);
  const b1 = await handleRequest(askRequest({ facility: 'shop2', session: 'c', ip: '203.0.113.7', body: contentsBody(false), depth: 2 }), env, { fetch: fetchImpl });
  assert.equal(b1.status, 200);
});
