/**
 * 上限判定の純粋関数。Durable Object もテストもここを通す。
 * 画像や質問文は引数に取らない（回数だけを見る）。
 */

export function blankState() {
  return { start: 0, counts: {} };
}

/**
 * 1つのカウンタを1つ進める。上限に達していたら進めない。
 * windowMs > 0 のときは固定窓（IP の 60 秒）。0 のときは日付や TTL で
 * オブジェクトごと捨てる単調カウンタ（店舗の1日、セッション）。
 *
 * @returns {{ok:boolean, state:object, count:number}}
 */
export function take(state, { field, limit, windowMs, now }) {
  const src = state && state.counts ? state : blankState();
  const next = { start: src.start || 0, counts: { ...src.counts } };
  const window = Number(windowMs) || 0;
  if (window > 0 && (next.start === 0 || now - next.start >= window)) {
    next.start = now;
    next.counts = {};
  }
  const cur = next.counts[field] || 0;
  const cap = Number(limit);
  if (!Number.isFinite(cap) || cap < 0) {
    return { ok: false, state: src, count: cur };
  }
  if (cur >= cap) return { ok: false, state: src, count: cur };
  next.counts[field] = cur + 1;
  if (window > 0 && !next.start) next.start = now;
  return { ok: true, state: next, count: cur + 1 };
}

/** アジア/東京の暦日（UTC+9、夏時間なし）。店舗の「本日」に使う。 */
export function tokyoDate(now) {
  const shifted = new Date(now + 9 * 60 * 60 * 1000);
  const y = shifted.getUTCFullYear();
  const m = String(shifted.getUTCMonth() + 1).padStart(2, '0');
  const d = String(shifted.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

const SLUG = /^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/;

export function cleanSlug(value, fallback) {
  if (typeof value !== 'string') return fallback;
  const s = value.trim();
  return SLUG.test(s) ? s : fallback;
}

const ALLOWED_MIME = new Set(['image/jpeg', 'image/png', 'image/webp']);
const MAX_TEXT_CHARS = 16_000;
const MAX_INLINE_CHARS = 600_000;
const MAX_CONTENTS = 1;
const MAX_PARTS = 2;
export const MAX_IMAGES = 1;
export const MAX_IMAGE_BYTES = 450_000;
/** Gemini 3 系の既定（media_resolution）は画像 1 枚 1,120 トークン。2.5 系は寸法のタイル課金なので多めに見る。 */
export const IMAGE_INPUT_TOKENS = 1120;
export const IMAGE_INPUT_TOKENS_2_5 = 2048;

export function imageInputTokens(model) {
  return String(model || '').includes('2.5') ? IMAGE_INPUT_TOKENS_2_5 : IMAGE_INPUT_TOKENS;
}

/**
 * 日本語・絵文字は多め、ASCII は 4 文字で 1 トークン。
 * 英日が並んだ登録文を、全部 1 文字 1 トークンとは数えない。
 */
export function estimateTextTokens(text) {
  let tokens = 0;
  const s = String(text || '');
  for (const ch of s) {
    const cp = ch.codePointAt(0);
    if (cp > 0xffff) tokens += 2;
    else if (cp <= 0x7f) tokens += 0.25;
    else tokens += 1;
  }
  return Math.ceil(tokens);
}

/** IPv4 はそのまま。IPv4 射影は IPv4 に戻す。IPv6 は /64 まで。 */
export function ipPrefix(ip) {
  if (typeof ip !== 'string') return 'unknown';
  let s = ip.trim().toLowerCase();
  if (!s || s === 'unknown') return 'unknown';
  const zone = s.indexOf('%');
  if (zone !== -1) s = s.slice(0, zone);
  if (/^\d{1,3}(?:\.\d{1,3}){3}$/.test(s)) return ipv4Key(s);
  const mapped = s.match(/^::ffff:(\d{1,3}(?:\.\d{1,3}){3})$/);
  if (mapped) return ipv4Key(mapped[1]);
  const mappedHex = s.match(/^::ffff:([0-9a-f]{1,4}):([0-9a-f]{1,4})$/);
  if (mappedHex) {
    const hi = parseInt(mappedHex[1], 16);
    const lo = parseInt(mappedHex[2], 16);
    return ipv4Key([(hi >> 8) & 255, hi & 255, (lo >> 8) & 255, lo & 255].join('.'));
  }
  const full = expandIPv6(s);
  if (!full) return 'bad';
  return 'v6:' + full.slice(0, 4).map((n) => n.toString(16)).join(':');
}

function ipv4Key(s) {
  const parts = s.split('.').map((n) => Number(n));
  if (parts.length !== 4 || parts.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) return 'bad';
  return 'v4:' + parts.join('.');
}

function expandIPv6(s) {
  if (s.includes('.')) return null;
  const halves = s.split('::');
  if (halves.length > 2) return null;
  const side = (part) => {
    if (!part) return [];
    return part.split(':').map((h) => {
      if (!/^[0-9a-f]{1,4}$/.test(h)) return NaN;
      return parseInt(h, 16);
    });
  };
  const head = side(halves[0]);
  const tail = halves.length === 2 ? side(halves[1]) : [];
  if (head.some((n) => Number.isNaN(n)) || tail.some((n) => Number.isNaN(n))) return null;
  if (halves.length === 1) return head.length === 8 ? head : null;
  const missing = 8 - head.length - tail.length;
  if (missing < 0) return null;
  return head.concat(Array(missing).fill(0), tail);
}
/** リポジトリのパックが実際に送る施設 ID。営業デモ用で、店舗の全体上限とは別枠。 */
export const SHIPPED_FACILITY_ALLOWLIST = 'demo-tempura-01:4:4:8:demo,sample-tempura-01:4:4:8:demo';

/**
 * クライアント本文を JSON.parse し、上流へ渡すオブジェクトを組み立て直す。
 * 残すのは contents（text と、許可した mime・サイズの inline_data）だけ。
 * generationConfig はサーバーが置く。systemInstruction はサーバーが渡したときだけ置く。
 * tools やクライアントの generationConfig / systemInstruction は捨てる。
 * エスケープされたキーも parse 後の名前で落ちる。
 */
export function buildUpstreamBody(bodyText, options) {
  if (typeof bodyText !== 'string') return null;
  let parsed;
  try { parsed = JSON.parse(bodyText); } catch { return null; }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null;
  const contents = sanitizeContents(parsed.contents);
  if (!contents) return null;
  const body = {
    contents,
    generationConfig: generationConfigObject(options && options.model, options && options.maxOutputTokens),
  };
  const system = options && options.systemInstruction;
  if (typeof system === 'string' && system.trim()) {
    body.systemInstruction = { parts: [{ text: system }] };
  }
  return body;
}

export function generationConfigObject(model, maxOutputTokens) {
  const cap = Math.max(1, Math.floor(Number(maxOutputTokens) || 1));
  const thinking = String(model).includes('2.5')
    ? { thinkingBudget: 0 }
    : { thinkingLevel: 'minimal' };
  return { responseMimeType: 'application/json', maxOutputTokens: cap, thinkingConfig: thinking };
}

/**
 * 入力トークンの見積もり。日本語は 1 文字 1 トークン、ASCII は 4 文字で 1。
 * 画像は Gemini 3 系なら 1,120、2.5 系なら 2,048。
 */
export function estimateInputTokens(body, model) {
  const contents = (body && body.contents) || [];
  let textChars = 0;
  let textTokens = 0;
  let images = 0;
  let imageBytes = 0;
  let parts = 0;
  for (const content of contents) {
    for (const part of (content && content.parts) || []) {
      parts += 1;
      if (part && typeof part.text === 'string') {
        textChars += part.text.length;
        textTokens += estimateTextTokens(part.text);
      }
      if (part && part.inline_data && part.inline_data.data) {
        images += 1;
        imageBytes += Math.floor(String(part.inline_data.data).length * 3 / 4);
      }
    }
  }
  return {
    textChars,
    textTokens,
    images,
    imageBytes,
    parts,
    contents: contents.length,
    tokens: textTokens + images * imageInputTokens(model),
  };
}

export function inputBudgetFor(route, limits) {
  const ask = limits && limits.askInputTokens;
  const translate = limits && limits.translateInputTokens;
  return route === 'ask' ? (ask || 6000) : (translate || 6000);
}

/** 予算を超える、画像が複数、または画像バイトが上限を超えるときは拒否する。 */
export function withinInputBudget(body, budget, model) {
  const est = estimateInputTokens(body, model);
  const cap = Number(budget);
  if (!Number.isFinite(cap) || cap < 1) return { ok: false, ...est };
  if (est.contents > MAX_CONTENTS || est.parts > MAX_PARTS || est.images > MAX_IMAGES) return { ok: false, ...est };
  if (est.imageBytes > MAX_IMAGE_BYTES) return { ok: false, ...est };
  if (est.tokens > cap) return { ok: false, ...est };
  return { ok: true, ...est };
}

export function upstreamHasImage(body) {
  const contents = body && body.contents;
  if (!Array.isArray(contents)) return false;
  for (const content of contents) {
    const parts = content && content.parts;
    if (!Array.isArray(parts)) continue;
    for (const part of parts) {
      if (part && part.inline_data && part.inline_data.data) return true;
    }
  }
  return false;
}

function sanitizeContents(contents) {
  if (!Array.isArray(contents) || contents.length === 0 || contents.length > MAX_CONTENTS) return null;
  const out = [];
  for (const content of contents) {
    if (!content || typeof content !== 'object' || Array.isArray(content)) return null;
    const partsIn = content.parts;
    if (!Array.isArray(partsIn) || partsIn.length === 0 || partsIn.length > MAX_PARTS) return null;
    const role = content.role === undefined || content.role === '' ? 'user' : content.role;
    if (role !== 'user' && role !== 'model') return null;
    const parts = [];
    for (const part of partsIn) {
      const cleaned = sanitizePart(part);
      if (cleaned.error) return null;
      if (cleaned.part) parts.push(cleaned.part);
    }
    if (!parts.length) return null;
    out.push({ role, parts });
  }
  return out.length ? out : null;
}

function sanitizePart(part) {
  if (!part || typeof part !== 'object' || Array.isArray(part)) return { error: true };
  for (const key of Object.keys(part)) {
    if (key !== 'text' && key !== 'inline_data' && key !== 'inlineData') return { error: true };
  }
  const out = {};
  if (typeof part.text === 'string') {
    if (part.text.length > MAX_TEXT_CHARS) return { error: true };
    if (part.text.trim()) out.text = part.text;
  }
  const inline = part.inline_data || part.inlineData;
  if (inline !== undefined && inline !== null) {
    if (typeof inline !== 'object' || Array.isArray(inline)) return { error: true };
    const mime = String(inline.mime_type || inline.mimeType || '').toLowerCase();
    const data = inline.data;
    if (typeof data !== 'string' || !data) return { error: true };
    if (!ALLOWED_MIME.has(mime)) return { error: true };
    if (data.length > MAX_INLINE_CHARS) return { error: true };
    if (!/^[A-Za-z0-9+/_-]+={0,2}$/.test(data)) return { error: true };
    out.inline_data = { mime_type: mime, data };
  }
  if (!out.text && !out.inline_data) return { empty: true };
  return { part: out };
}

const INLINE_NEEDLES = [
  new TextEncoder().encode('"inline_data"'),
  new TextEncoder().encode('"inlineData"'),
];

/** 画像パートがあるか。JSON 全体は解釈せず、バイト列の一致だけを見る。 */
export function containsInlineData(bytes) {
  if (!bytes || !bytes.length) return false;
  for (const needle of INLINE_NEEDLES) {
    if (indexOfBytes(bytes, needle) !== -1) return true;
  }
  return false;
}

export function indexOfBytes(hay, needle) {
  const n = needle.length;
  if (!n || hay.length < n) return -1;
  const last = hay.length - n;
  outer: for (let i = 0; i <= last; i++) {
    for (let j = 0; j < n; j++) {
      if (hay[i + j] !== needle[j]) continue outer;
    }
    return i;
  }
  return -1;
}

/**
 * ルートと画像の有無から、店舗カウンタのフィールドと上限を決める。
 * depth が 2 以上なのに画像がある場合は、ここでは数えない（呼び出し側が拒否する）。
 */
export function shopBucket(route, hasImage, limits, facilityId) {
  const caps = facilityCaps(limits, facilityId);
  const translate = caps ? caps.translate : limits.shopDailyTranslations;
  const imageAsk = caps ? caps.imageAsk : limits.shopDailyImageAsks;
  const textAsk = caps ? caps.textAsk : limits.shopDailyTextAsks;
  if (route === 'translate') return { field: 'translate', limit: translate, scope: 'translate' };
  if (hasImage) return { field: 'image_ask', limit: imageAsk, scope: 'image_ask' };
  return { field: 'text_ask', limit: textAsk, scope: 'text_ask' };
}

export function facilityCaps(limits, facilityId) {
  const facilities = limits && limits.facilities;
  if (!facilityId || typeof facilityId !== 'string' || !facilities) return null;
  if (facilities instanceof Map) return facilities.has(facilityId) ? facilities.get(facilityId) : null;
  if (!Object.hasOwn(facilities, facilityId)) return null;
  return facilities[facilityId];
}

/**
 * 最初の加算で決めた破棄時刻は延ばさない。
 * すでにアラームがあるときはその時刻を返す。
 */
export function nextAlarm(existingAlarm, now, ttlMs) {
  if (existingAlarm) return existingAlarm;
  const ttl = Number(ttlMs) || 0;
  if (ttl <= 0) return null;
  return now + ttl;
}

const TOKEN_SCALE = 1000;

/**
 * 毎分の IP はトークンバケット。capacity が一度に使える回数、refill が 1 窓で戻る回数。
 * 客が同時に押しても burst までは通り、スクリプトは refill で頭打ちになる。
 */
export function takeBucket(state, { capacity, refill, windowMs, now }) {
  const src = state && state.counts ? state : blankState();
  const cap = Math.max(1, Math.floor(Number(capacity) || 1));
  const add = Math.max(1, Math.floor(Number(refill) || 1));
  const window = Math.max(1, Math.floor(Number(windowMs) || 60_000));
  const capMilli = cap * TOKEN_SCALE;
  let milli = src.counts.milli;
  const fresh = milli === undefined || !src.start;
  if (fresh) milli = capMilli;
  else {
    const elapsed = Math.max(0, now - src.start);
    const gained = Math.floor((elapsed * add * TOKEN_SCALE) / window);
    milli = Math.min(capMilli, milli + gained);
  }
  const nextStart = now;
  if (milli < TOKEN_SCALE) {
    return { ok: false, state: { start: nextStart, counts: { milli: Math.floor(milli) } }, count: 0 };
  }
  return { ok: true, state: { start: nextStart, counts: { milli: Math.floor(milli - TOKEN_SCALE) } }, count: 1 };
}

export function refundBucket(state, { capacity, now }) {
  const src = state && state.counts ? state : blankState();
  const capMilli = Math.max(1, Math.floor(Number(capacity) || 1)) * TOKEN_SCALE;
  let milli = src.counts.milli;
  if (milli === undefined) milli = capMilli;
  milli = Math.min(capMilli, milli + TOKEN_SCALE);
  return { ok: true, state: { start: src.start || now, counts: { milli: Math.floor(milli) } }, count: 1 };
}

/** 加算を戻す。窓が切れていたら何もしない。 */
export function release(state, { field, windowMs, now }) {
  const src = state && state.counts ? state : blankState();
  const window = Number(windowMs) || 0;
  if (window > 0 && src.start && now - src.start >= window) {
    return { ok: true, state: src, count: 0 };
  }
  const cur = src.counts[field] || 0;
  if (cur <= 0) return { ok: true, state: src, count: 0 };
  const next = { start: src.start || 0, counts: { ...src.counts } };
  next.counts[field] = cur - 1;
  return { ok: true, state: next, count: cur - 1 };
}

export function parseFacilityAllowlist(raw, shop, demo) {
  const text = typeof raw === 'string' && raw.trim() ? raw.trim() : '';
  const out = new Map();
  if (!text) return out;
  for (const part of text.split(',')) {
    const bits = part.split(':').map((s) => s.trim());
    const id = bits[0];
    if (!SLUG.test(id || '')) continue;
    const flagged = (bits[4] || '').toLowerCase() === 'demo' || id === 'demo';
    const base = flagged ? demo : shop;
    const num = (index, fallback) => {
      if (bits[index] === undefined || bits[index] === '') return fallback;
      const v = Number(bits[index]);
      return Number.isFinite(v) && v >= 0 ? v : fallback;
    };
    out.set(id, {
      translate: num(1, base.translate),
      imageAsk: num(2, base.imageAsk),
      textAsk: num(3, base.textAsk),
      demo: flagged,
    });
  }
  return out;
}

export function sessionBucket(route, limits) {
  if (route === 'translate') return { field: 'translate', limit: limits.sessionMaxTranslations, scope: 'translate' };
  return { field: 'ask', limit: limits.sessionMaxQuestions, scope: 'ask' };
}

export function limitsFromEnv(env) {
  const n = (key, fallback) => {
    const raw = env && env[key];
    if (raw === undefined || raw === null || raw === '') return fallback;
    const v = Number(raw);
    if (!Number.isFinite(v) || v < 0) return fallback;
    return v;
  };
  const limits = {
    shopDailyTranslations: n('SHOP_DAILY_TRANSLATIONS', 60),
    shopDailyImageAsks: n('SHOP_DAILY_IMAGE_ASKS', 60),
    shopDailyTextAsks: n('SHOP_DAILY_TEXT_ASKS', 120),
    demoDailyTranslations: n('DEMO_DAILY_TRANSLATIONS', 4),
    demoDailyImageAsks: n('DEMO_DAILY_IMAGE_ASKS', 4),
    demoDailyTextAsks: n('DEMO_DAILY_TEXT_ASKS', 8),
    globalDailyCalls: n('GLOBAL_DAILY_CALLS', 100),
    demoDailyCalls: n('DEMO_DAILY_CALLS', 32),
    ipDailyCalls: n('IP_DAILY_CALLS', 100),
    ipFacilityDailyCalls: n('IP_FACILITY_DAILY_CALLS', 100),
    translateInputTokens: n('TRANSLATE_INPUT_TOKENS', 6000),
    askInputTokens: n('ASK_INPUT_TOKENS', 6000),
    sessionMaxTranslations: n('SESSION_MAX_TRANSLATIONS', 10),
    sessionMaxQuestions: n('SESSION_MAX_QUESTIONS', 20),
    ipRatePerMin: n('IP_RATE_PER_MIN', 10),
    ipRateBurst: (env && env.IP_RATE_BURST !== undefined && env.IP_RATE_BURST !== '') ? n('IP_RATE_BURST', 0) : 0,
    depthCap: n('DEPTH_CAP', 3),
    maxOutTranslate: n('MAX_OUT_TRANSLATE', 3200),
    maxOutAsk: n('MAX_OUT_ASK', 1024),
    askTimeoutMs: n('ASK_TIMEOUT_MS', 12000),
    translateTimeoutMs: n('TRANSLATE_TIMEOUT_MS', 25000),
    sessionTtlSec: n('SESSION_TTL_SEC', 43200),
    maxBodyBytes: n('MAX_BODY_BYTES', 800_000),
    textOnlyMaxBytes: n('TEXT_ONLY_MAX_BYTES', 32_000),
    model: (env && typeof env.GEMINI_MODEL === 'string' && env.GEMINI_MODEL.trim()) || 'gemini-3.5-flash-lite',
    ipHashSalt: (env && env.IP_HASH_SALT) || 'culturelens-ask-proxy-v1',
  };
  const allowRaw = env && typeof env.FACILITY_ALLOWLIST === 'string' && env.FACILITY_ALLOWLIST.trim()
    ? env.FACILITY_ALLOWLIST
    : SHIPPED_FACILITY_ALLOWLIST;
  limits.facilities = parseFacilityAllowlist(allowRaw, {
    translate: limits.shopDailyTranslations,
    imageAsk: limits.shopDailyImageAsks,
    textAsk: limits.shopDailyTextAsks,
  }, {
    translate: limits.demoDailyTranslations,
    imageAsk: limits.demoDailyImageAsks,
    textAsk: limits.demoDailyTextAsks,
  });
  return limits;
}
