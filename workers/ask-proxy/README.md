# culturelens-ask-proxy

本番の来訪者（店舗の客）が、Gemini の API キーを自分で入れずに、拡張翻訳と「見たものを聞く／深掘り」を使うための Cloudflare Worker。

デモと JOE の確認は、これまでどおりブラウザから利用者のキーで直接呼ぶ（BYOK）。その切替はクライアントの `ai-config.js` にある。この Worker は、その設定が `proxy` のときだけ使う。

**この手順どおりにデプロイしてはいない。** `wrangler deploy` は実行していない。秘密の値も置いていない。

## 既存の Worker との関係

`https://culturelens-endpoint.joe-wolf-woof.workers.dev`（`/event`、`/report`、`/health`）は動いているが、ソースはこのリポジトリに無い。計測と誤り報告の経路には手を入れず、AI の中継だけを別 Worker としてここに置いた。`/event` と `/report` はこの Worker では 404 になる。

本番の静的サイトは `gh-pages` から出る。作業の基点は `main`。`gh-pages` は `main` と CNAME の末尾改行以外同じなので、この Worker を `main` にマージしても Pages の配信ファイルは増えず、本番サイトもこの Worker も自動では変わらない。Worker の公開は、下の手順を JOE が実行したときだけ起きる。

## エンドポイント

| メソッド | パス | 役割 |
|---|---|---|
| `GET` | `/health` | `{ "ok": true, "service": "culturelens-ask-proxy" }` |
| `POST` | `/translate` | 拡張翻訳を Gemini へ中継 |
| `POST` | `/ask` | 質問・深掘りを Gemini へ中継 |
| `OPTIONS` | 上記 | CORS のプリフライト |

クライアントが付けるヘッダ:

| ヘッダ | 意味 |
|---|---|
| `X-CL-Session` | セッション ID（英数・`_`・`-`、64 文字まで）。回数の合計に使う |
| `X-CL-Facility` | 施設 ID。無い・不正なら `unscoped` として数える（空のまま上限を回避できない） |
| `X-CL-Depth` | 質問の段。1 が最初の質問、2 と 3 が深掘り。翻訳では不要 |

本文は Gemini の `contents` だけを JSON で送る。`generationConfig` と `maxOutputTokens` はクライアントが付けない。Worker がサーバー側の上限（翻訳 2048、質問 1024）を先頭に足す。モデルもサーバー側（既定 `gemini-3.5-flash-lite`）。キーはクエリに出さず、`x-goog-api-key` ヘッダで Gemini に渡す。

深掘り 2 段目以降（`X-CL-Depth` が 2 以上）の本文に `inline_data` / `inlineData` があると `IMAGE_NOT_ALLOWED` で、Gemini には送らない。画像の有無はヘッダではなく本文のバイト列で見る（JSON 全体は解釈しない）。

## エラーコード

応答は `{ "ok": false, "error": "<CODE>", "scope"?: "translate"|"image_ask"|"text_ask"|"ask" }`。Gemini のエラー文は返さない（質問や画像がエコーされるのを避ける）。`UPSTREAM` のときだけ `upstreamStatus` に数値を付ける。

| code | HTTP | クライアントの扱い |
|---|---|---|
| `SHOP_DAILY_CAP` | 429 | 店舗の本日上限。質問側は指定の混雑文。翻訳結果は消さない |
| `SESSION_CAP` | 429 | セッション上限。回数は表示しない |
| `IP_RATE_LIMIT` | 429 | 同じ IP の 1 分あたり |
| `DEPTH_CAP` | 400 | 段数の上限（既定 3）を超えた |
| `IMAGE_NOT_ALLOWED` | 400 | 2 段目以降に画像がある |
| `ORIGIN_NOT_ALLOWED` | 403 | 許可していない Origin。CORS ヘッダは付けない |
| `BAD_REQUEST` | 400 | 本文・セッション ID が契約と違う |
| `TIMEOUT` | 504 | 質問の待ちが切れた（既定 12 秒。翻訳は 25 秒。どちらも現行の 45 秒より短い） |
| `UPSTREAM` | 502 | Gemini が 2xx 以外を返した |
| `NOT_CONFIGURED` | 500 | 秘密または Durable Object が無い。名前や値は返さない |

Origin が付いていないリクエスト（curl など）は CORS では落とさず、本文の検査まで進む。ブラウザは Origin を付ける。

許可する Origin（完全一致。末尾一致はしない）:

- `https://culturelens.jp`
- `https://www.culturelens.jp`
- `https://joe-wolf-woof.github.io`

`ALLOWED_ORIGINS` にカンマ区切りで入れると、この3つを置き換える。空なら上の3つ。

## 上限（初期値）

JOE の決定（2026-12-04）。すべて `[vars]` またはダッシュボードの変数で変えられる。

| 変数 | 初期値 |
|---|---|
| `SHOP_DAILY_TRANSLATIONS` | 60 |
| `SHOP_DAILY_IMAGE_ASKS` | 60（画像付きの初回質問） |
| `SHOP_DAILY_TEXT_ASKS` | 120（深掘り。テキストのみ） |
| `SESSION_MAX_TRANSLATIONS` | 10 |
| `SESSION_MAX_QUESTIONS` | 20（初回と深掘りを合わせた数） |
| `IP_RATE_PER_MIN` | 5 |
| `DEPTH_CAP` | 3（最初の質問 + 深掘り 2 段） |
| `MAX_OUT_TRANSLATE` | 2048 |
| `MAX_OUT_ASK` | 1024 |
| `ASK_TIMEOUT_MS` | 12000 |
| `TRANSLATE_TIMEOUT_MS` | 25000 |

店舗の「本日」は日本時間の暦日。セッションは最初の加算から `SESSION_TTL_SEC`（既定 12 時間）で捨てる。セッション ID を作り直すとセッション回数は戻る。店舗の日次と IP は戻らない。

費用の確認（`calculate.py`、保守トークン、有料の `gemini-3.5-flash-lite`、1 USD = 160.35 JPY、Workers の $5 を 1 店舗が全額持つ）: この上限を毎日・出力上限まで使った月は約 **¥4,948**。販売価格 ¥5,980 に対して粗利約 **¥1,032（17.3%）**。提案にあった 80 / 80 / 160 の月約 ¥6,330 は、この価格を超える。

## 回数の置き場所

**SQLite の Durable Objects を使う。** オブジェクトは3種類で、中身は整数のカウンタだけ。

- `ip:<hash>` … 60 秒の固定窓。IP そのものは名前に入れず、SHA-256 の一部だけを使う
- `session:<id>` … 翻訳回数と質問回数
- `shop:<facility>:<YYYY-MM-DD>` … 翻訳 / 画像付き質問 / テキスト深掘り

Rate Limiting binding は窓が 10 秒か 60 秒だけで、ロケーションごとの概算でもある。1 分あたりの IP には使えるが、店舗の 1 日やセッションの合計は表せない。上限の数字を env で変えることとも合わないので、IP も含めて Durable Object に寄せた。

KV は結果整合なので、同時に来たリクエストが日次上限を超えて Gemini に届きうる。費用の歯止めにはしない。

Free（デモ）と Paid（本番）:

- Durable Objects はどちらのプランでも使える。新規に作れるのは SQLite 版だけで、この Worker は `new_sqlite_classes` にしている。
- Worker の CPU は Free が 1 リクエスト 10ms、Paid が既定 30 秒（最大 5 分）。待っている I/O（Gemini の応答待ち、DO の待ち）は CPU に入らない。
- 画像を `JSON.parse` しない。先頭が `contents` であることと、`generationConfig` が無いことを文字列で見て、画像パートは `"inline_data"` のバイト列があるかだけを見る。DO にはそのバイトを渡さない。
- デモを Free で動かすのは、呼び出しが少なく画像をパースしない前提。CPU の Error 1102 が出るなら、そのデモ用 Worker も Paid にする。本番は Paid（決定済み）。Free の 10 万リクエスト/日はアカウント全体の合算なので、本番の客には使わない。

## 画像を保存しない

中継のあいだメモリに載るだけで、Cache API・KV・Durable Object・ログには書かない。成功時の Gemini 応答は、本文を解釈せずそのまま返す。失敗時の Gemini 本文は読まずに捨てる（プロンプトや画像がエラー文に混ざることがあるため）。

クライアントの表示文と、このディレクトリのコメントにも同じ方針を書いてある。

## 秘密

名前は `GEMINI_API_KEY` だけ。値は wrangler の secret としてアカウントに置く。`[vars]` にもソースにも書かない。

```bash
npx wrangler secret put GEMINI_API_KEY
```

## ローカル確認

デプロイは不要。テストは Node だけで上限コードを確認する。

```bash
cd workers/ask-proxy
node --test
```

Worker ランタイムで触る場合（アカウントへの公開はしない）:

```bash
cd workers/ask-proxy
npx wrangler@4 dev --local
```

`--local` でも秘密が無いと `/translate` と `/ask` は `NOT_CONFIGURED` になる。値をシェルの履歴に残したくないときは、デプロイ前と同じ `wrangler secret put` ではなく、ローカル用に `.dev.vars`（このリポジトリにはコミットしない）へ自分のマシンだけで置く。

## デプロイ（JOE が実行する。この変更では実行していない）

1. Cloudflare は本番用アカウントを Paid にする。デモ用に分けるなら、その Worker だけ Free でもこの同じソースで動く。
2. `npx wrangler secret put GEMINI_API_KEY`
3. 必要ならダッシュボードで `[vars]` の数字を変える。
4. `npx wrangler deploy`
5. 出た `*.workers.dev` の URL を、クライアントの `ai-config.js` の `proxyBase` に入れ、`mode` を `proxy` にする。それまではサイトは従来の直接呼び出しのまま。
6. `gh-pages` は自動では更新されない。サイト側の変更を本番に出すときは、`main` を確認したあと JOE が `gh-pages` を合わせる。CNAME の末尾改行だけが今の差分なので、合わせるときにその 1 行を潰さない。

Gemini の有料枠（入力を製品改善に使わない枠）にするかどうかは、まだ JOE の判断が残っている。客の写真を中継する本番では有料枠を推奨する。
