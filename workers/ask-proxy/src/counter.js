/**
 * 回数カウンタ。Durable Object（SQLite）の薄いアダプタと、同じ状態機械。
 *
 * 選んだ理由（Free のデモ / Paid の本番）:
 * - 店舗の1日とセッションは「回数の合計」であり、レートではない。
 *   Workers の Rate Limiting binding は窓が 10 秒か 60 秒だけで、日次も
 *   セッション合計も表せない。さらにロケーションごとに概算なので、
 *   費用の上限を厳密に守れない。
 * - KV は結果整合で、同時リクエストが上限を突き抜ける。費用の歯止めには使わない。
 * - Durable Objects はオブジェクト単位で直列化されるので、同じ店舗・同じ
 *   セッションの加算は競合しない。Free でも Paid でも SQLite バックエンドの
 *   Durable Objects が使える（新規のキーバリューバックエンドは使わない）。
 * - DO へ渡すのはフィールド名と数値だけ。画像バイトは渡さない。
 *   Gemini を待っている時間は CPU に入らない。
 *   本番（Paid）は CPU 既定 30 秒なので、同じ形のまま余裕がある。
 */
import { blankState, nextAlarm, refundBucket, release, take, takeBucket } from './caps.js';

export function stateFromRows(rows) {
  const state = blankState();
  for (const row of rows || []) {
    if (row.k === '__start') state.start = row.v;
    else state.counts[row.k] = row.v;
  }
  return state;
}

export function rowsFromState(state) {
  const rows = [];
  if (state.start) rows.push({ k: '__start', v: state.start });
  for (const [k, v] of Object.entries(state.counts)) rows.push({ k, v });
  return rows;
}

export class CapCounter {
  constructor(ctx, env) {
    this.ctx = ctx;
    this.env = env;
  }

  async fetch(request) {
    let msg;
    try {
      msg = await request.json();
    } catch {
      return Response.json({ ok: false }, { status: 400 });
    }
    let sql;
    try {
      sql = this.ctx.storage.sql;
      sql.exec('CREATE TABLE IF NOT EXISTS bucket (k TEXT PRIMARY KEY, v INTEGER NOT NULL)');
    } catch {
      return Response.json({ ok: false, error: true }, { status: 500 });
    }
    const rows = sql.exec('SELECT k, v FROM bucket').toArray();
    const before = stateFromRows(rows);
    const now = Date.now();
    const args = {
      field: msg.field,
      limit: msg.limit,
      windowMs: msg.windowMs || 0,
      now,
    };
    const releasing = msg.op === 'release';
    const result = msg.bucket
      ? (releasing ? refundBucket(before, { capacity: msg.capacity, now }) : takeBucket(before, {
        capacity: msg.capacity,
        refill: msg.refill,
        windowMs: msg.windowMs,
        now,
      }))
      : (releasing ? release(before, args) : take(before, args));
    if (result.state !== before) {
      try {
        sql.exec('DELETE FROM bucket');
        for (const row of rowsFromState(result.state)) {
          sql.exec('INSERT INTO bucket (k, v) VALUES (?, ?)', row.k, row.v);
        }
        if (!releasing && msg.ttlMs && this.ctx.storage.getAlarm && this.ctx.storage.setAlarm) {
          const existing = await this.ctx.storage.getAlarm();
          const at = nextAlarm(existing, now, msg.ttlMs);
          if (at && at !== existing) await this.ctx.storage.setAlarm(at);
        }
      } catch {
        return Response.json({ ok: false, error: true }, { status: 500 });
      }
    }
    return Response.json({ ok: releasing ? true : result.ok, count: result.count });
  }

  async alarm() {
    await this.ctx.storage.deleteAll();
  }
}
