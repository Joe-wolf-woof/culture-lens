/**
 * culturelens-ask-proxy
 *
 * 本番の来訪者向けに、拡張翻訳と「見たものを聞く／深掘り」を Gemini へ中継する。
 * サーバー側のキーは秘密 GEMINI_API_KEY（名前だけ。値はコミットしない）。
 *
 * 画像の扱い: 中継のみ。Cache・KV・Durable Object・console に書かない。
 * Durable Object に渡すのはカウンタのフィールド名と整数だけ。
 * 応答ログも method / path / status / error / ms / route だけ。
 */
import { ERROR, MODEL_ALLOWLIST, SECRET_NAME, statusFor } from './contract.js';
import {
  buildUpstreamBody,
  cleanSlug,
  facilityCaps,
  inputBudgetFor,
  ipPrefix,
  limitsFromEnv,
  sessionBucket,
  shopBucket,
  tokyoDate,
  upstreamHasImage,
  withinInputBudget,
} from './caps.js';
import { checkOrigin, corsHeaders } from './cors.js';
import { safeLog } from './log.js';
import { CapCounter } from './counter.js';

export { CapCounter };

const API_BASE = 'https://generativelanguage.googleapis.com/v1beta/models';

function json(origin, code, extra) {
  const status = statusFor(code);
  const body = { ok: false, error: code };
  if (extra && typeof extra === 'object') {
    if (extra.scope) body.scope = extra.scope;
    if (typeof extra.upstreamStatus === 'number') body.upstreamStatus = extra.upstreamStatus;
  }
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', ...corsHeaders(origin) },
  });
}

function routeOf(pathname) {
  if (pathname === '/translate' || pathname === '/translate/') return 'translate';
  if (pathname === '/ask' || pathname === '/ask/') return 'ask';
  if (pathname === '/health' || pathname === '/health/') return 'health';
  return null;
}

async function readBytes(request, maxBytes) {
  if (!request.body) return { error: ERROR.BAD_REQUEST };
  const reader = request.body.getReader();
  const chunks = [];
  let total = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > maxBytes) {
      try { await reader.cancel(); } catch { /* already closed */ }
      return { error: ERROR.BAD_REQUEST };
    }
    chunks.push(value);
  }
  const bytes = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return { bytes };
}

async function hashId(value, salt) {
  const data = new TextEncoder().encode(`${salt}\n${value}`);
  const buf = await crypto.subtle.digest('SHA-256', data);
  const hex = [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');
  return hex.slice(0, 32);
}

async function takeCounter(env, name, msg) {
  try {
    const id = env.CAP_COUNTER.idFromName(name);
    const stub = env.CAP_COUNTER.get(id);
    const res = await stub.fetch('https://counter.internal/', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(msg),
    });
    if (!res || !res.ok) return { ok: false, error: true };
    const data = await res.json();
    if (!data || typeof data.ok !== 'boolean' || data.error) return { ok: false, error: true };
    return data;
  } catch {
    return { ok: false, error: true };
  }
}

export async function handleRequest(request, env, deps) {
  const started = Date.now();
  const fetchImpl = (deps && deps.fetch) || fetch;
  const url = new URL(request.url);
  const route = routeOf(url.pathname);
  const originCheck = checkOrigin(request, env);
  const origin = originCheck.ok ? originCheck.origin : null;

  if (!originCheck.ok) {
    safeLog({ method: request.method, path: url.pathname, status: 403, error: ERROR.ORIGIN_NOT_ALLOWED, ms: Date.now() - started, route: route || '' });
    return json(null, ERROR.ORIGIN_NOT_ALLOWED);
  }

  if (request.method === 'OPTIONS') {
    return new Response(null, { status: 204, headers: corsHeaders(origin) });
  }

  if (route === 'health' && request.method === 'GET') {
    return new Response(JSON.stringify({ ok: true, service: 'culturelens-ask-proxy' }), {
      status: 200,
      headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', ...corsHeaders(origin) },
    });
  }

  if (!route || route === 'health') {
    const status = request.method === 'GET' || request.method === 'POST' ? 404 : 405;
    safeLog({ method: request.method, path: url.pathname, status, error: 'not_found', ms: Date.now() - started, route: '' });
    return new Response(JSON.stringify({ ok: false, error: 'not found' }), {
      status,
      headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', ...corsHeaders(origin) },
    });
  }

  if (request.method !== 'POST') {
    safeLog({ method: request.method, path: url.pathname, status: 405, error: 'method', ms: Date.now() - started, route });
    return new Response(JSON.stringify({ ok: false, error: 'method not allowed' }), {
      status: 405,
      headers: { 'Content-Type': 'application/json', Allow: 'POST, OPTIONS', ...corsHeaders(origin) },
    });
  }

  const limits = limitsFromEnv(env);
  const sessionId = cleanSlug(request.headers.get('X-CL-Session'), '');
  if (!sessionId) return json(origin, ERROR.BAD_REQUEST);
  const facilityId = cleanSlug(request.headers.get('X-CL-Facility'), '');
  if (!facilityId || !facilityCaps(limits, facilityId)) {
    safeLog({ method: 'POST', path: url.pathname, status: 403, error: ERROR.FACILITY_NOT_ALLOWED, ms: Date.now() - started, route });
    return json(origin, ERROR.FACILITY_NOT_ALLOWED);
  }
  const depth = Number(request.headers.get('X-CL-Depth') || (route === 'translate' ? '1' : ''));
  if (route === 'ask') {
    if (!Number.isInteger(depth) || depth < 1) return json(origin, ERROR.BAD_REQUEST);
    if (depth > limits.depthCap) return json(origin, ERROR.DEPTH_CAP);
  }

  if (!env || !env[SECRET_NAME]) return json(origin, ERROR.NOT_CONFIGURED);
  if (!env.CAP_COUNTER) return json(origin, ERROR.NOT_CONFIGURED);

  const ipRaw = request.headers.get('CF-Connecting-IP') || 'unknown';
  const ipHash = await hashId(ipPrefix(ipRaw), limits.ipHashSalt);
  const day = tokyoDate(Date.now());
  const holds = [];

  async function hold(name, msg) {
    const result = await takeCounter(env, name, msg);
    if (result && result.ok) holds.push({ name, msg });
    return result;
  }

  async function refundAll() {
    for (let i = holds.length - 1; i >= 0; i--) {
      const held = holds[i];
      await takeCounter(env, held.name, { ...held.msg, op: 'release' });
    }
  }

  function counterFailed(result) {
    return !result || result.error;
  }

  const burst = limits.ipRateBurst > 0 ? limits.ipRateBurst : limits.ipRatePerMin;
  const ipTake = await hold(`ip:${ipHash}`, {
    bucket: true,
    capacity: burst,
    refill: limits.ipRatePerMin,
    windowMs: 60_000,
    ttlMs: 120_000,
  });
  if (counterFailed(ipTake)) {
    await refundAll();
    safeLog({ method: 'POST', path: url.pathname, status: 503, error: ERROR.COUNTER_UNAVAILABLE, ms: Date.now() - started, route });
    return json(origin, ERROR.COUNTER_UNAVAILABLE);
  }
  if (!ipTake.ok) {
    safeLog({ method: 'POST', path: url.pathname, status: 429, error: ERROR.IP_RATE_LIMIT, ms: Date.now() - started, route });
    return json(origin, ERROR.IP_RATE_LIMIT);
  }

  const ipDayTake = await hold(`ipday:${ipHash}:${day}`, {
    field: 'n',
    limit: limits.ipDailyCalls,
    windowMs: 0,
    ttlMs: 36 * 60 * 60 * 1000,
  });
  if (counterFailed(ipDayTake)) {
    await refundAll();
    safeLog({ method: 'POST', path: url.pathname, status: 503, error: ERROR.COUNTER_UNAVAILABLE, ms: Date.now() - started, route });
    return json(origin, ERROR.COUNTER_UNAVAILABLE);
  }
  if (!ipDayTake.ok) {
    safeLog({ method: 'POST', path: url.pathname, status: 429, error: ERROR.IP_DAILY_CAP, ms: Date.now() - started, route });
    return json(origin, ERROR.IP_DAILY_CAP);
  }

  const ipFacilityTake = await hold(`ipfac:${ipHash}:${facilityId}:${day}`, {
    field: 'n',
    limit: limits.ipFacilityDailyCalls,
    windowMs: 0,
    ttlMs: 36 * 60 * 60 * 1000,
  });
  if (counterFailed(ipFacilityTake)) {
    await refundAll();
    safeLog({ method: 'POST', path: url.pathname, status: 503, error: ERROR.COUNTER_UNAVAILABLE, ms: Date.now() - started, route });
    return json(origin, ERROR.COUNTER_UNAVAILABLE);
  }
  if (!ipFacilityTake.ok) {
    safeLog({ method: 'POST', path: url.pathname, status: 429, error: ERROR.IP_DAILY_CAP, ms: Date.now() - started, route });
    return json(origin, ERROR.IP_DAILY_CAP);
  }

  const textOnly = route === 'ask' && depth >= 2;
  const maxBytes = textOnly ? limits.textOnlyMaxBytes : limits.maxBodyBytes;
  const read = await readBytes(request, maxBytes);
  if (read.error) return json(origin, read.error);

  let bodyText;
  try {
    bodyText = new TextDecoder('utf-8', { fatal: true }).decode(read.bytes);
  } catch {
    return json(origin, ERROR.BAD_REQUEST);
  }

  const model = MODEL_ALLOWLIST.indexOf(limits.model) === -1 ? 'gemini-3.5-flash-lite' : limits.model;
  const maxOut = route === 'ask' ? limits.maxOutAsk : limits.maxOutTranslate;
  const upstreamBody = buildUpstreamBody(bodyText, { model, maxOutputTokens: maxOut });
  if (!upstreamBody) return json(origin, ERROR.BAD_REQUEST);
  const budget = withinInputBudget(upstreamBody, inputBudgetFor(route, limits), model);
  if (!budget.ok) return json(origin, ERROR.INPUT_TOO_LARGE);
  const hasImage = upstreamHasImage(upstreamBody);
  if (textOnly && hasImage) return json(origin, ERROR.IMAGE_NOT_ALLOWED);
  const facility = facilityCaps(limits, facilityId);

  const session = sessionBucket(route, limits);
  const sessionTake = await hold(`session:${sessionId}`, {
    field: session.field,
    limit: session.limit,
    windowMs: 0,
    ttlMs: limits.sessionTtlSec * 1000,
  });
  if (counterFailed(sessionTake)) {
    await refundAll();
    safeLog({ method: 'POST', path: url.pathname, status: 503, error: ERROR.COUNTER_UNAVAILABLE, ms: Date.now() - started, route });
    return json(origin, ERROR.COUNTER_UNAVAILABLE);
  }
  if (!sessionTake.ok) {
    safeLog({ method: 'POST', path: url.pathname, status: 429, error: ERROR.SESSION_CAP, ms: Date.now() - started, route });
    return json(origin, ERROR.SESSION_CAP, { scope: session.scope });
  }

  const shop = shopBucket(route, hasImage, limits, facilityId);
  const shopTake = await hold(`shop:${facilityId}:${day}`, {
    field: shop.field,
    limit: shop.limit,
    windowMs: 0,
    ttlMs: 36 * 60 * 60 * 1000,
  });
  if (counterFailed(shopTake)) {
    await refundAll();
    safeLog({ method: 'POST', path: url.pathname, status: 503, error: ERROR.COUNTER_UNAVAILABLE, ms: Date.now() - started, route });
    return json(origin, ERROR.COUNTER_UNAVAILABLE);
  }
  if (!shopTake.ok) {
    safeLog({ method: 'POST', path: url.pathname, status: 429, error: ERROR.SHOP_DAILY_CAP, ms: Date.now() - started, route });
    return json(origin, ERROR.SHOP_DAILY_CAP, { scope: shop.scope });
  }

  const poolName = facility.demo ? `demo-pool:${day}` : `global:${day}`;
  const poolLimit = facility.demo ? limits.demoDailyCalls : limits.globalDailyCalls;
  const poolCode = facility.demo ? ERROR.DEMO_DAILY_CAP : ERROR.GLOBAL_DAILY_CAP;
  const poolScope = facility.demo ? 'demo' : 'global';
  const poolTake = await hold(poolName, {
    field: 'n',
    limit: poolLimit,
    windowMs: 0,
    ttlMs: 36 * 60 * 60 * 1000,
  });
  if (counterFailed(poolTake)) {
    await refundAll();
    safeLog({ method: 'POST', path: url.pathname, status: 503, error: ERROR.COUNTER_UNAVAILABLE, ms: Date.now() - started, route });
    return json(origin, ERROR.COUNTER_UNAVAILABLE);
  }
  if (!poolTake.ok) {
    safeLog({ method: 'POST', path: url.pathname, status: 429, error: poolCode, ms: Date.now() - started, route });
    return json(origin, poolCode, { scope: poolScope });
  }

  const timeoutMs = route === 'ask' ? limits.askTimeoutMs : limits.translateTimeoutMs;
  const geminiUrl = `${API_BASE}/${model}:generateContent`;
  let upstream;
  try {
    upstream = await fetchImpl(geminiUrl, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-goog-api-key': env[SECRET_NAME],
      },
      body: JSON.stringify(upstreamBody),
      signal: AbortSignal.timeout(timeoutMs),
    });
  } catch (err) {
    // タイムアウトは Gemini が受け付けたあとに切れうるので、回数は戻さない。
    // 接続そのものが失敗したときだけ、リクエストが Gemini に届く前として戻す。
    const timedOut = err && (err.name === 'TimeoutError' || err.name === 'AbortError');
    if (!timedOut) await refundAll();
    const code = timedOut ? ERROR.TIMEOUT : ERROR.UPSTREAM;
    safeLog({ method: 'POST', path: url.pathname, status: statusFor(code), error: code, ms: Date.now() - started, route });
    return json(origin, code);
  }

  if (!upstream.ok) {
    const upstreamStatus = upstream.status;
    try { await upstream.body?.cancel(); } catch { /* 本文は読まない */ }
    safeLog({ method: 'POST', path: url.pathname, status: 502, error: ERROR.UPSTREAM, ms: Date.now() - started, route });
    return json(origin, ERROR.UPSTREAM, { upstreamStatus });
  }

  safeLog({ method: 'POST', path: url.pathname, status: 200, ms: Date.now() - started, route });
  const headers = new Headers(corsHeaders(origin));
  headers.set('Content-Type', 'application/json');
  headers.set('Cache-Control', 'no-store');
  return new Response(upstream.body, { status: 200, headers });
}

export default {
  async fetch(request, env) {
    return handleRequest(request, env);
  },
};
