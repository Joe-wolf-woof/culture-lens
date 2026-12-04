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

/**
 * 本文の先頭に generationConfig をサーバー側の値で足す。
 * クライアントが maxOutputTokens を自分で上げられないように、
 * 本文に generationConfig / maxOutputTokens が既にある場合は拒否する。
 * JSON.parse はしない（画像の展開を避ける）。
 */
export function wrapContents(bodyText, generationConfigJson) {
  if (typeof bodyText !== 'string') return null;
  const trimmed = bodyText.trim();
  if (!trimmed.startsWith('{') || !trimmed.endsWith('}')) return null;
  if (/"(?:generationConfig|maxOutputTokens)"/.test(trimmed)) return null;
  if (!/^\{\s*"contents"\s*:/.test(trimmed)) return null;
  return `{${generationConfigJson},${trimmed.slice(1)}`;
}

export function generationConfigJson(model, maxOutputTokens) {
  const cap = Math.max(1, Math.floor(Number(maxOutputTokens) || 1));
  const thinking = String(model).includes('2.5')
    ? '"thinkingConfig":{"thinkingBudget":0}'
    : '"thinkingConfig":{"thinkingLevel":"minimal"}';
  return `"generationConfig":{"responseMimeType":"application/json","maxOutputTokens":${cap},${thinking}}`;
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
export function shopBucket(route, hasImage, limits) {
  if (route === 'translate') return { field: 'translate', limit: limits.shopDailyTranslations, scope: 'translate' };
  if (hasImage) return { field: 'image_ask', limit: limits.shopDailyImageAsks, scope: 'image_ask' };
  return { field: 'text_ask', limit: limits.shopDailyTextAsks, scope: 'text_ask' };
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
  return {
    shopDailyTranslations: n('SHOP_DAILY_TRANSLATIONS', 60),
    shopDailyImageAsks: n('SHOP_DAILY_IMAGE_ASKS', 60),
    shopDailyTextAsks: n('SHOP_DAILY_TEXT_ASKS', 120),
    sessionMaxTranslations: n('SESSION_MAX_TRANSLATIONS', 10),
    sessionMaxQuestions: n('SESSION_MAX_QUESTIONS', 20),
    ipRatePerMin: n('IP_RATE_PER_MIN', 5),
    depthCap: n('DEPTH_CAP', 3),
    maxOutTranslate: n('MAX_OUT_TRANSLATE', 2048),
    maxOutAsk: n('MAX_OUT_ASK', 1024),
    askTimeoutMs: n('ASK_TIMEOUT_MS', 12000),
    translateTimeoutMs: n('TRANSLATE_TIMEOUT_MS', 25000),
    sessionTtlSec: n('SESSION_TTL_SEC', 43200),
    maxBodyBytes: n('MAX_BODY_BYTES', 4_000_000),
    textOnlyMaxBytes: n('TEXT_ONLY_MAX_BYTES', 65_536),
    model: (env && typeof env.GEMINI_MODEL === 'string' && env.GEMINI_MODEL.trim()) || 'gemini-3.5-flash-lite',
    ipHashSalt: (env && env.IP_HASH_SALT) || 'culturelens-ask-proxy-v1',
  };
}
