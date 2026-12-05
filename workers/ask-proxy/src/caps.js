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
const MAX_TEXT_CHARS = 6_000;
const MAX_INLINE_CHARS = 600_000;
const MAX_CONTENTS = 1;
const MAX_PARTS = 2;
export const MAX_IMAGES = 1;
export const MAX_IMAGE_BYTES = 450_000;
/** 長辺約 1024px の画像を、公式のタイル課金より多めに見たトークン数。 */
export const IMAGE_INPUT_TOKENS = 2048;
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
 * 入力トークンの見積もり。日本語は 1 文字を 1 トークンとみなす（ASCII より多い側）。
 * 画像はファイルサイズではなく、1 枚あたり IMAGE_INPUT_TOKENS で多めに見る。
 */
export function estimateInputTokens(body) {
  const contents = (body && body.contents) || [];
  let textChars = 0;
  let images = 0;
  let imageBytes = 0;
  let parts = 0;
  for (const content of contents) {
    for (const part of (content && content.parts) || []) {
      parts += 1;
      if (part && typeof part.text === 'string') textChars += part.text.length;
      if (part && part.inline_data && part.inline_data.data) {
        images += 1;
        imageBytes += Math.floor(String(part.inline_data.data).length * 3 / 4);
      }
    }
  }
  return {
    textChars,
    images,
    imageBytes,
    parts,
    contents: contents.length,
    tokens: textChars + images * IMAGE_INPUT_TOKENS,
  };
}

export function inputBudgetFor(route, limits) {
  const ask = limits && limits.askInputTokens;
  const translate = limits && limits.translateInputTokens;
  return route === 'ask' ? (ask || 6000) : (translate || 6000);
}

/** 予算を超える、画像が複数、または画像バイトが上限を超えるときは拒否する。 */
export function withinInputBudget(body, budget) {
  const est = estimateInputTokens(body);
  const cap = Number(budget);
  if (!Number.isFinite(cap) || cap < 1) return { ok: false, ...est };
  if (est.contents > MAX_CONTENTS || est.parts > MAX_PARTS || est.images > MAX_IMAGES) return { ok: false, ...est };
  if (est.imageBytes > MAX_IMAGE_BYTES) return { ok: false, ...est };
  if (est.textChars > cap || est.tokens > cap) return { ok: false, ...est };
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
    ipDailyCalls: n('IP_DAILY_CALLS', 60),
    translateInputTokens: n('TRANSLATE_INPUT_TOKENS', 6000),
    askInputTokens: n('ASK_INPUT_TOKENS', 6000),
    sessionMaxTranslations: n('SESSION_MAX_TRANSLATIONS', 10),
    sessionMaxQuestions: n('SESSION_MAX_QUESTIONS', 20),
    ipRatePerMin: n('IP_RATE_PER_MIN', 5),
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
