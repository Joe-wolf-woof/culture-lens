/**
 * ログに出してよいキーだけを残す。
 * 画像バイト、質問文、本文、APIキー、IP、セッションID、施設IDはここを通さない。
 * 画像は中継するだけで、保存もログもしない。
 */
const ALLOWED = ['method', 'path', 'status', 'error', 'ms', 'route'];

export function safeLogLine(fields) {
  const out = {};
  if (!fields || typeof fields !== 'object') return '{}';
  for (const key of ALLOWED) {
    if (fields[key] !== undefined) out[key] = fields[key];
  }
  return JSON.stringify(out);
}

export function safeLog(fields) {
  console.log(safeLogLine(fields));
}
