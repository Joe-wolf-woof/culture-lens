import { DEFAULT_ORIGINS, ERROR } from './contract.js';

export function allowedOrigins(env) {
  const raw = env && env.ALLOWED_ORIGINS;
  if (typeof raw === 'string' && raw.trim()) {
    return raw.split(',').map((s) => s.trim()).filter(Boolean);
  }
  return DEFAULT_ORIGINS.slice();
}

/**
 * Origin が無いリクエスト（curl、サーバ間）も許可リストに無い Origin も拒否する。
 * ブラウザは必ず Origin を付ける。サブドメインの末尾一致はしない
 * （culturelens.jp.evil.example を弾く）。
 */
export function checkOrigin(request, env) {
  const origin = request.headers.get('Origin');
  if (!origin) return { ok: false, error: ERROR.ORIGIN_NOT_ALLOWED, origin: null };
  const list = allowedOrigins(env);
  if (list.indexOf(origin) === -1) return { ok: false, error: ERROR.ORIGIN_NOT_ALLOWED, origin };
  return { ok: true, origin };
}

export function corsHeaders(origin) {
  if (!origin) return { Vary: 'Origin' };
  return {
    'Access-Control-Allow-Origin': origin,
    'Access-Control-Allow-Methods': 'POST, GET, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type, X-CL-Session, X-CL-Facility, X-CL-Depth, X-CL-Image',
    'Access-Control-Max-Age': '86400',
    Vary: 'Origin',
  };
}
