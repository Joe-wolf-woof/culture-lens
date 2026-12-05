# culturelens-ask-proxy

本番の来訪者（店舗の客）が、Gemini の API キーを自分で入れずに、拡張翻訳と「見たものを聞く／深掘り」を使うための Cloudflare Worker。

デモと JOE の確認は、これまでどおりブラウザから利用者のキーで直接呼ぶ（BYOK）。その切替はクライアントの `ai-config.js` にある。この Worker は、その設定が `proxy` のときだけ使う。

**この手順どおりにデプロイしてはいない。** `wrangler deploy` は実行していない。秘密の値も置いていない。

## 既存の Worker との関係

`https://culturelens-endpoint.joe-wolf-woof.workers.dev`（`/event`、`/report`、`/health`）は動いているが、ソースはこのリポジトリに無い。計測と誤り報告の経路には手を入れず、AI の中継だけを別 Worker としてここに置いた。`/event` と `/report` はこの Worker では 404 になる。

本番の静的サイトは `gh-pages` から出る。作業の基点は `main`。この Worker を `main` にマージしても Pages の配信ファイルは増えず、本番サイトもこの Worker も自動では変わらない。`gh-pages` をいつ合わせるかは JOE が別に決める。Worker の公開は、下の手順を JOE が実行したときだけ起きる。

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
| `X-CL-Facility` | 許可リストにある施設 ID。無い・未知なら `FACILITY_NOT_ALLOWED`。`unscoped` は使わない |
| `X-CL-Depth` | 質問の段。1 が最初の質問、2 と 3 が深掘り。翻訳では不要 |

本文は JSON で受け、`JSON.parse` したあと組み立て直す。上流へ残すのは `contents` だけ（`text` と、許可した mime・サイズの `inline_data`）。`generationConfig` はサーバーが置く（翻訳の出力上限 3200、質問 1024）。`systemInstruction` はサーバーが渡したときだけ置く。`tools` やクライアントの `generationConfig` / `systemInstruction`、それ以外のキーは捨てる。キー名を Unicode エスケープしても parse 後の名前で落ちる。モデルはサーバー側（既定 `gemini-3.5-flash-lite`）。キーはクエリに出さず、`x-goog-api-key` ヘッダで Gemini に渡す。

許可する画像は `image/jpeg`、`image/png`、`image/webp` の 1 枚まで。base64 は 600,000 文字まで、デコード後は 450,000 バイトまで。本文は翻訳も質問も `contents` を 1 つ、パートを 2 つまで。1 パートの文字数は 16,000 まで。日本語は 1 文字 1 トークン、ASCII は 4 文字で 1 トークン、絵文字は 1 文字 2 トークンと数える。画像は Gemini 3 系なら 1 枚 1,120 トークン（公式の既定）、2.5 系なら 2,048 トークン。合計が翻訳 6,000、質問 6,000 を超えると `INPUT_TOO_LARGE`。生の本文は 800,000 バイト（テキストだけなら 32,000 バイト）を超えた時点で、パースする前に拒否する。深掘り 2 段目以降に画像があると `IMAGE_NOT_ALLOWED`。

Origin、施設 ID、IP の回数は、本文を読む前に見る。

翻訳の出力上限は、ブラウザから直接呼ぶ経路と同じ 3200 にした。2048 のままだと、英日の拡張翻訳 JSON（タグが複数あるとき）が途中で切れる。

## エラーコード

応答は `{ "ok": false, "error": "<CODE>", "scope"?: "translate"|"image_ask"|"text_ask"|"ask" }`。Gemini のエラー文は返さない（質問や画像がエコーされるのを避ける）。`UPSTREAM` のときだけ `upstreamStatus` に数値を付ける。

| code | HTTP | クライアントの扱い |
|---|---|---|
| `SHOP_DAILY_CAP` | 429 | その施設の本日上限。質問側は指定の混雑文。翻訳結果は消さない |
| `GLOBAL_DAILY_CAP` | 429 | 店舗を合わせた本日上限。来訪者には、そのお店の混雑とは別の文を出す |
| `DEMO_DAILY_CAP` | 429 | デモ施設だけの本日上限。店舗の全体上限とは別 |
| `SESSION_CAP` | 429 | セッション上限。回数は表示しない |
| `IP_RATE_LIMIT` | 429 | 同じ IP の 1 分あたり |
| `IP_DAILY_CAP` | 429 | 同じ IP の 1 日 |
| `INPUT_TOO_LARGE` | 400 | 入力が 1 回の予算を超えた |
| `DEPTH_CAP` | 400 | 段数の上限（既定 3）を超えた |
| `IMAGE_NOT_ALLOWED` | 400 | 2 段目以降に画像がある |
| `FACILITY_NOT_ALLOWED` | 403 | 施設 ID が許可リストに無い、またはヘッダが無い |
| `ORIGIN_NOT_ALLOWED` | 403 | Origin が無い、または許可リストに無い。CORS ヘッダは付けない |
| `BAD_REQUEST` | 400 | 本文・セッション ID が契約と違う |
| `TIMEOUT` | 504 | 質問の待ちが切れた（既定 12 秒。翻訳は 25 秒。どちらも現行の 45 秒より短い） |
| `UPSTREAM` | 502 | Gemini が 2xx 以外を返した、または応答前に接続が切れた |
| `COUNTER_UNAVAILABLE` | 503 | 回数の記録に失敗した。Gemini は呼ばない |
| `NOT_CONFIGURED` | 500 | 秘密または Durable Object が無い。名前や値は返さない |

Origin が付いていないリクエスト（curl など）は拒否する。ブラウザは Origin を付ける。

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
| `IP_RATE_PER_MIN` | 10（1 分で戻る回数） |
| `IP_RATE_BURST` | 20（同時に使える回数） |
| `IP_DAILY_CALLS` | 100（施設をまたいだ、同じ接続の 1 日） |
| `IP_FACILITY_DAILY_CALLS` | 100（施設ごとの、同じ接続の 1 日） |
| `DEPTH_CAP` | 3（最初の質問 + 深掘り 2 段） |
| `MAX_OUT_TRANSLATE` | 3200（直接呼び出しと同じ。英日 JSON が切れないようにした） |
| `MAX_OUT_ASK` | 1024 |
| `TRANSLATE_INPUT_TOKENS` | 6000 |
| `ASK_INPUT_TOKENS` | 6000 |
| `GLOBAL_DAILY_CALLS` | 100（デモ以外の施設の合計） |
| `DEMO_DAILY_CALLS` | 32（デモ施設だけの合計。全体上限とは別） |
| `DEMO_DAILY_TRANSLATIONS` | 4 |
| `DEMO_DAILY_IMAGE_ASKS` | 4 |
| `DEMO_DAILY_TEXT_ASKS` | 8 |
| `FACILITY_ALLOWLIST` | `demo-tempura-01:4:4:8:demo,sample-tempura-01:4:4:8:demo` |
| `ASK_TIMEOUT_MS` | 12000 |
| `TRANSLATE_TIMEOUT_MS` | 25000 |

店舗の「本日」は日本時間の暦日。セッションの Durable Object は、最初の加算のときにだけ破棄時刻を決める。その後の加算では延ばさない。既定は `SESSION_TTL_SEC`（12 時間 = 43200 秒）。セッション ID を作り直すとセッション回数は戻る。施設の日次、全体の日次、IP は戻らない。

施設 ID は `FACILITY_ALLOWLIST` にあるものだけ通す。`id` だけならその施設は上の店舗上限を使う。`id:翻訳:画像質問:テキスト深掘り` で個別の回数にする。末尾に `:demo` を付けるとデモ施設で、店舗の全体上限には入れない。出荷時の ID はパックの `facility_id` と同じ `demo-tempura-01` と `sample-tempura-01`。どちらも 1 日 4 / 4 / 8。リストに無い ID、`constructor` や `__proto__`、ヘッダが空のリクエストは `FACILITY_NOT_ALLOWED`。共有の `unscoped` バケットは無い。判定は `Map` で行い、オブジェクトの原型にある名前は通さない。

`GLOBAL_DAILY_CALLS` はデモ以外の施設をまたいだ 1 日の合計。`DEMO_DAILY_CALLS` はデモ施設だけの合計で、店舗の 100 回とは別のカウンタ。デモが上限に達しても店舗は止まらず、店舗が全体上限に達してもデモは止まらない。全体上限に当たった応答は `GLOBAL_DAILY_CAP` で、お店の混雑とは別のコード。

接続の数え方は、IPv4 はそのアドレス、IPv4 に射影された IPv6（`::ffff:`）は中の IPv4、IPv6 は /64 プレフィックス。同じ家や同じ携帯の /64 は 1 つにまとまる。別の /64 を大量に使える場合は、この歯止めを越えられる。

毎分はトークンバケット。一度に 20 回まで使え、1 分ごとに 10 回戻る。店の Wi-Fi で 2、3 人が同時に押しても、最初のまとまりは通る。スクリプトが続けると 1 分 10 回で頭打ちになる。

1 日の回数は 2 段。`IP_FACILITY_DAILY_CALLS`（100）は施設と接続の組。ある店の Wi-Fi の利用は、他の店の枠を減らさない。`IP_DAILY_CALLS`（100）は施設をまたいだ同じ接続の天井で、全体上限と同じ数。1 つの接続が施設 ID を替えても、1 日 100 回を超えて Gemini には届かない。費用の天井は、これまでどおり店舗の `GLOBAL_DAILY_CALLS` 100 とデモの 32。接続の枠を上げても、この 2 つは増えない。

残る穴は、送信元の /64 を複数使える場合と、1 つの店の来客が 1 日に 100 回を超える場合。後者は全体上限と同じ線で止まる。Origin はリクエストに付けられるので、Origin だけでは送信者を特定できない。同じキャリアの IPv4 を見知らぬ人と共有しているときは、施設ごとの枠のおかげで他店の利用とは混ざらないが、施設をまたいだ 100 回には一緒に数えられる。

タイムアウトは回数を戻さない。Gemini が受け付けたあとに待ち時間だけ切れた場合、課金が残ることがあるため。接続そのものが失敗して Gemini に届く前の失敗だけ、そのリクエストで増やした回数を戻す。上限で拒否したリクエストは、超えたバケットは増やさない。それより前に通ったバケットは回数に残る。Gemini が HTTP で応答した場合（2xx 以外を含む）は戻さない。回数の記録そのものが失敗したときは Gemini を呼ばず `COUNTER_UNAVAILABLE` を返す。

月次の上限は運用者の予算から置いている。全体の 1 日 100 回は、いちばん高い呼び出し（画像つき翻訳）が毎日上限まで使われた場合の見積もりから決めた。入力 6,000 トークンはこの Worker が拒否する上限と同じ。thinking の 256 は、minimal の実測ではなく、見積もりに足している余裕。

- モデルは有料の `gemini-3.5-flash-lite`（標準）。入力 $0.30 / 100 万トークン、出力 $2.50 / 100 万トークン（thinking も出力の単価）。
- 1 回の最悪値は、入力 6,000 トークン（この Worker が拒否する上限）＋出力 3,200 トークン＋ thinking の余裕 256 トークン。画像の見積もりは Gemini 3 系で 1,120 だが、予算の天井は 6,000 のまま。
- 1 回の金額は 6000/1,000,000×0.30 + 3456/1,000,000×2.50 = $0.01044。円への換算は 1 USD = 160.35 JPY で、約 ¥1.67。
- 店舗の 100 回とデモの 32 回を足すと 132 回/日。132 × 30 日 × $0.01044 = $41.34。同じ換算で約 ¥6,630。これは Gemini の分だけで、Cloudflare Workers の有料プラン（$5 / 月）を含まない。$5 は同じ換算で約 ¥802。足すと約 ¥7,430。
- 質問の出力上限は 1,024 なので、翻訳より高くはならない。画像のトークンはピクセル数で決まり、ファイルサイズではない。2,048 はその画像を多めに見た数で、コードが入力予算から引く。

## 回数の置き場所

**SQLite の Durable Objects を使う。** 中身は整数のカウンタだけ。

- `ip:<hash>` … 接続のトークンバケット。IPv6 は /64、IPv4 射影は IPv4 に戻してからハッシュする
- `ipday:<hash>:<YYYY-MM-DD>` … 施設をまたいだ、同じ接続の 1 日
- `ipfac:<hash>:<facility>:<YYYY-MM-DD>` … 施設ごとの、同じ接続の 1 日
- `session:<id>` … 翻訳回数と質問回数。破棄時刻は最初の加算から 12 時間で、延長しない
- `shop:<facility>:<YYYY-MM-DD>` … 翻訳 / 画像付き質問 / テキスト深掘り。施設は許可リストの ID だけ
- `global:<YYYY-MM-DD>` … デモ以外の施設の合計
- `demo-pool:<YYYY-MM-DD>` … デモ施設だけの合計

Rate Limiting binding は窓が 10 秒か 60 秒だけで、ロケーションごとの概算でもある。1 分あたりの IP には使えるが、店舗の 1 日やセッションの合計は表せない。上限の数字を env で変えることとも合わないので、IP も含めて Durable Object に寄せた。

KV は結果整合なので、同時に来たリクエストが日次上限を超えて Gemini に届きうる。費用の歯止めにはしない。

Free（デモ）と Paid（本番）:

- Durable Objects はどちらのプランでも使える。新規に作れるのは SQLite 版だけで、この Worker は `new_sqlite_classes` にしている。
- Worker の CPU は Free が 1 リクエスト 10ms、Paid が既定 30 秒（最大 5 分）。待っている I/O（Gemini の応答待ち、DO の待ち）は CPU に入らない。
- 本文は `JSON.parse` してから、許可したフィールドだけを組み立て直す。Durable Object に渡すのはフィールド名と整数だけで、画像バイトは渡さない。
- 画像を含む JSON の parse は Free の CPU 10ms を超えうる。本番は Paid（決定済み）。デモを Free で動かし、CPU の Error 1102 が出るなら、そのデモ用 Worker も Paid にする。Free の 10 万リクエスト/日はアカウント全体の合算なので、本番の客には使わない。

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
6. `gh-pages` は自動では更新されない。サイト側の変更を本番に出すときは、`main` を確認したあと JOE が `gh-pages` を別に合わせる。

Gemini の有料枠（入力を製品改善に使わない枠）にするかどうかは、まだ JOE の判断が残っている。客の写真を中継する本番では有料枠を推奨する。
