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
 * - Worker 本体の CPU は Free で 10ms。画像の JSON.parse はしない。
 *   DO へ渡すのはフィールド名と数値だけ。Gemini を待っている時間は CPU に入らない。
 *   本番（Paid）は CPU 既定 30 秒なので、同じ形のまま余裕がある。
 */
import { blankState, take } from './caps.js';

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
    const sql = this.ctx.storage.sql;
    sql.exec('CREATE TABLE IF NOT EXISTS bucket (k TEXT PRIMARY KEY, v INTEGER NOT NULL)');
    const rows = sql.exec('SELECT k, v FROM bucket').toArray();
    const result = take(stateFromRows(rows), {
      field: msg.field,
      limit: msg.limit,
      windowMs: msg.windowMs || 0,
      now: Date.now(),
    });
    if (result.ok) {
      sql.exec('DELETE FROM bucket');
      for (const row of rowsFromState(result.state)) {
        sql.exec('INSERT INTO bucket (k, v) VALUES (?, ?)', row.k, row.v);
      }
      if (msg.ttlMs) {
        await this.ctx.storage.setAlarm(Date.now() + Number(msg.ttlMs));
      }
    }
    return Response.json({ ok: result.ok, count: result.count });
  }

  async alarm() {
    await this.ctx.storage.deleteAll();
  }
}
