/**
 * culturelens-ask-proxy の公開契約。
 * クライアント（ask シート）はこの error コードだけを見て文言を選ぶ。
 * 画像バイト・質問文・APIキーはこのオブジェクトには入らない。
 *
 * 上限の数値は初期値。実行時は Worker の vars（環境変数）が上書きする。
 * コードを変えずにダッシュボードまたは wrangler.toml の [vars] で変更できる。
 */

export const ERROR = {
  SHOP_DAILY_CAP: 'SHOP_DAILY_CAP',
  GLOBAL_DAILY_CAP: 'GLOBAL_DAILY_CAP',
  DEMO_DAILY_CAP: 'DEMO_DAILY_CAP',
  SESSION_CAP: 'SESSION_CAP',
  IP_RATE_LIMIT: 'IP_RATE_LIMIT',
  IP_DAILY_CAP: 'IP_DAILY_CAP',
  INPUT_TOO_LARGE: 'INPUT_TOO_LARGE',
  DEPTH_CAP: 'DEPTH_CAP',
  IMAGE_NOT_ALLOWED: 'IMAGE_NOT_ALLOWED',
  FACILITY_NOT_ALLOWED: 'FACILITY_NOT_ALLOWED',
  ORIGIN_NOT_ALLOWED: 'ORIGIN_NOT_ALLOWED',
  BAD_REQUEST: 'BAD_REQUEST',
  TIMEOUT: 'TIMEOUT',
  UPSTREAM: 'UPSTREAM',
  COUNTER_UNAVAILABLE: 'COUNTER_UNAVAILABLE',
  NOT_CONFIGURED: 'NOT_CONFIGURED',
};

/** 来訪者向けの3文言に対応するコード。これ以外はクライアントが F-30 型の案内に落とす。 */
export const VISITOR_LIMIT_CODES = [
  ERROR.SHOP_DAILY_CAP,
  ERROR.GLOBAL_DAILY_CAP,
  ERROR.DEMO_DAILY_CAP,
  ERROR.SESSION_CAP,
  ERROR.IP_RATE_LIMIT,
  ERROR.IP_DAILY_CAP,
];

export const DEFAULTS = {
  shopDailyTranslations: 60,
  shopDailyImageAsks: 60,
  shopDailyTextAsks: 120,
  demoDailyTranslations: 4,
  demoDailyImageAsks: 4,
  demoDailyTextAsks: 8,
  globalDailyCalls: 100,
  demoDailyCalls: 32,
  ipDailyCalls: 100,
  ipFacilityDailyCalls: 100,
  translateInputTokens: 6000,
  askInputTokens: 6000,
  sessionMaxTranslations: 10,
  sessionMaxQuestions: 20,
  ipRatePerMin: 10,
  ipRateBurst: 20,
  depthCap: 3,
  maxOutTranslate: 3200,
  maxOutAsk: 1024,
  askTimeoutMs: 12000,
  translateTimeoutMs: 25000,
  sessionTtlSec: 43200,
  maxBodyBytes: 800_000,
  textOnlyMaxBytes: 32_000,
  model: 'gemini-3.5-flash-lite',
};

export const DEFAULT_ORIGINS = [
  'https://culturelens.jp',
  'https://www.culturelens.jp',
  'https://joe-wolf-woof.github.io',
];

export const MODEL_ALLOWLIST = [
  'gemini-3.5-flash-lite',
  'gemini-3.5-flash',
  'gemini-3-flash-preview',
  'gemini-flash-latest',
  'gemini-2.5-flash',
];

/** 秘密の名前だけ。値はリポジトリに置かない。 */
export const SECRET_NAME = 'GEMINI_API_KEY';

export function statusFor(code) {
  switch (code) {
    case ERROR.SHOP_DAILY_CAP:
    case ERROR.GLOBAL_DAILY_CAP:
    case ERROR.DEMO_DAILY_CAP:
    case ERROR.SESSION_CAP:
    case ERROR.IP_RATE_LIMIT:
    case ERROR.IP_DAILY_CAP:
      return 429;
    case ERROR.ORIGIN_NOT_ALLOWED:
    case ERROR.FACILITY_NOT_ALLOWED:
      return 403;
    case ERROR.COUNTER_UNAVAILABLE:
      return 503;
    case ERROR.TIMEOUT:
      return 504;
    case ERROR.UPSTREAM:
      return 502;
    case ERROR.NOT_CONFIGURED:
      return 500;
    default:
      return 400;
  }
}
