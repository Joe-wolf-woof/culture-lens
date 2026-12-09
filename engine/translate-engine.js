/**
 * engine/translate-engine.js ― 拡張翻訳エンジン
 *
 * 単なる直訳ではなく、映像＋語り手の言葉から
 * 「文化・歴史・語り手の感情」の文脈を JSON で抽出する。
 *
 * プロンプト設計（心理学・行動科学の知見を組み込み済み）:
 * - 情報ギャップ理論（Loewenstein）: 「知っているつもり」と「知らないこと」の
 *   落差を1つだけ鋭く提示すると好奇心が最大化する。タグを並べるのではなく
 *   "cultural_gap" を1つに絞らせる。
 * - 自己関連効果: 受け手（英語圏の生活者）の日常と接続する一文を必ず入れる。
 * - 具体性効果: 抽象的な文化説明ではなく、感覚（匂い・手触り・音・温度）で語る。
 * - 物語輸送: 語り手の感情と小さなエピソードを字幕に残す（無難な説明との差分）。
 *   ただしエピソードは入力に実在する場合のみ。2026-11-17の実機実験で、言葉なし
 *   実行時に "grandmother's house" という来歴の捏造が混入したため、プロンプトに
 *   【事実の扱い】として接地ルールを明文化した（一般的な文化知識の補足は可、
 *   語り手個人の事情の創作は禁止）。
 *
 * Gemini キーが無ければ API_KEY_REQUIRED を投げる（B-9）。モック（木彫り熊の
 * デモデータ）は、利用者がデモを明示選択した場合にだけ main.js が使う。
 * モデルフォールバックは HowLink の「見せる」高速化と同じ処方:
 * 軽量モデル（lite）を先頭に試し、モデルごとのタイムアウトと全体デッドラインで
 * 応答の遅いモデルに引きずられないようにする。400/404/429/503 とタイムアウトで次へ。
 *
 * 【再発防止】thinking 制御のパラメータはモデル世代で異なる（混在させると 400）:
 * - Gemini 3 系（gemini-3* / gemini-flash-latest）→ thinkingLevel を使う。
 *   2.5 系の thinkingBudget を送ると、モデルにより 400 INVALID_ARGUMENT になる
 *   （2026-11-22 実機で gemini-3.5-flash-lite が thinkingBudget: 0 を拒否し、
 *   当時の即時 throw のためフォールバックも効かず全体が失敗した）。
 * - Gemini 2.5 系 → thinkingBudget を使う。thinkingLevel を送ると 400 になる。
 * 世代の判定は thinkingConfigFor() に集約してある。パラメータを一律に送らないこと。
 * また、モデルごとの仕様差は今後も起こりうるため、400 でも次のモデルへ進む。
 */

const API_BASE = 'https://generativelanguage.googleapis.com/v1beta/models';
const MODEL_CANDIDATES = [
  'gemini-3.5-flash-lite',
  'gemini-3.5-flash',
  'gemini-3-flash-preview',
  'gemini-flash-latest',
  'gemini-2.5-flash',
];
// モデルごとのタイムアウト(ms)。MODEL_CANDIDATES と同じ順序。
// CultureLens は日英バイリンガルJSON（maxOutputTokens 3200）を返す重い呼び出しのため、
// HowLink の処方（[8000, 9000, 5000, 4000]）より各値を長めに取る:
// 先頭の lite は「速さ優先だが生成量は多い」ので 12s、2番手 flash は品質本命として 15s、
// 後段は保険として短めにし、全体デッドライン 45s で必ず打ち切る。
const MODEL_TIMEOUTS_MS = [12000, 15000, 10000, 8000, 10000];
const OVERALL_DEADLINE_MS = 45000;
const KEY_STORAGE = 'etw_gemini_api_key';
const MODEL_STORAGE = 'etw_gemini_model';

// localStorage の getter 自体が SecurityError を投げる環境では「キー未設定」として扱う
// （起動時の hasApiKey() で止まらないように）
export function getApiKey() { try { return localStorage.getItem(KEY_STORAGE) || ''; } catch (e) { return ''; } }
export function hasApiKey() { return !!getApiKey(); }
// キー未設定でAI生成が呼ばれたことを示すエラー（B-9 キーレス分離）。
// 呼び出し側はこれを「AI生成は追加機能で、キーが必要」という案内に変える。
// 登録スポットの表示はこのエラーの対象外（キーに依存しない）。
export function apiKeyRequiredError() {
  const e = new Error('APIキー未設定のため、AI生成は利用できません');
  e.code = 'API_KEY_REQUIRED';
  return e;
}
export function setApiKey(k) {
  try { localStorage.setItem(KEY_STORAGE, k); localStorage.removeItem(MODEL_STORAGE); } catch (e) { /* 保存できない環境では設定画面を閉じるだけ */ }
}

/* 字幕・タグ・「なぜ大切か」・好奇心フックに共通。en/ja と zh/ko の両方のプロンプトに入れる。 */
const CAPTION_WRITING_RULES = `
【画面に書くこと】
- 見えているものを書く。
- 店や店主の意図、客層（常連、隠れ家など）、雰囲気を事実として言い切らない。この店のメニューに何があるかも、写真から確認できない限り断定しない。
- 一般的な習慣は「一般的に」や「〜とされる」のようにぼかして書く。
- 国や地域を主語にしない。誤解されやすい点を、日本の側から説明する。
- curiosity_hook は、見えているものについて来訪者が尋ねる問いにする。来訪者自身の国や地域について尋ねない。
- curiosity_hook は、見えている対象そのものについての具体的な問いにする。許すのは、それが何か／どう作られ・使われるか／なぜその形・見た目なのか、の3種類だけ。
- curiosity_hook を来訪者に問い返す形（「あなたの〜では」「あなたは〜しますか」「your」「you」「你」「당신」など）にしない。
- curiosity_hook を、地域・国・文化をひとまとめにした比較の問い（「あなたの地域のカフェでは」「西洋では／日本では」「海外では」）にしない。
- curiosity_hook で、ほかの国や外国の人を引き合いに出さない（「お国ではどう呼びますか」「海外でも買えますか」「Do foreigners like this?」「다른 나라에도 있나요?」など）。
- 悪い例: 「あなたの地域のカフェでは、季節の移り変わりをどう取り入れていますか？」 良い例: 「この手編みのかぼちゃは、何でできていますか？」
- 語り口はあたたかく保つ。事実を断定する大げさな比喩は使わない。
`.trim();

export const EXTENDED_TRANSLATION_PROMPT = `
あなたは「拡張翻訳」エンジンです。入力は (1) 現地の景色・モノを写した画像、(2) 語り手が自分の言葉（日本語）で語ったテキストです。
受け手は英語圏の一般生活者です。Google翻訳やGoogleレンズのような「正確だが無難で退屈な説明」は禁止です。

やること:
1. literal_translation: 語り手の言葉の忠実な英訳。言葉がない場合は空文字にする。
2. extended_translation: 感情と文脈が伝わる英語の字幕（2文以内）。語り手の声の温度を残すこと。ただし下記の【事実の扱い】と【画面に書くこと】を厳守すること。
3. tags: 画像の中のモノ・風景について2〜4個。各タグには、その文化でそれが大切な理由（why_it_matters）を含める。x,y は画像内の位置（0〜1）。
4. cultural_gap: 見えているものについて、受け手が最も驚く点を「1つだけ」選んで書く。国や地域を主語にしない。誤解されやすい点を、日本の側から説明する。問いの形にはしない。
5. curiosity_hook: 見えているものについて、来訪者が次に尋ねたくなる「問い」を1文で。来訪者自身の国や地域の話は聞かない。見えている対象そのものについての具体的な問い（それが何か／どう作られ・使われるか／なぜその形・見た目か）にし、来訪者への問い返しや、地域・国・文化をひとまとめにした比較の問いにしない。
6. speaker_emotion: 語り手の感情を英語1語＋短い根拠。言葉がない場合は推定せず、空文字にする。
7. 日本語版: 英語フィールドそれぞれに対応する自然な日本語版も返す。literal_translation_ja は literal_translation に対応する日本語（語り手の言葉を整えた文でよい）。extended_translation_ja は extended_translation の感情と文脈を保った日本語（字幕調、2文以内）。tags の各要素には title_ja / description_ja / why_it_matters_ja を付ける。cultural_gap_ja / curiosity_hook_ja も同様に付ける。日本語版にも【事実の扱い】と【画面に書くこと】を厳守すること（英語版にない来歴や事情を日本語版で足さない）。

【事実の扱い（最重要）】
- 事実として書いてよいのは、(a) 語り手の言葉に実際に含まれていること、(b) 画像に実際に写っていること、の2種類だけ。加えて、対象物そのものに関する文化・歴史の一般知識は補ってよい。
- 語り手の個人的な来歴（誰の家か、誰にもらったか、いつ・どこで手に入れたか、家族との思い出など）は、言葉に明示されていない限り絶対に創作しない。"my grandmother's house" のような一人称のエピソードも作らない。
- 言葉がない場合は、語り手の感情・事情・来歴を推定しない。extended_translation は画像の事実と文化的文脈だけで構成する。
- 受け手の日常との接続は「〜に相当する」「〜のようなものだ」という比喩・例えの形でのみ行い、語り手側の事実として書かない。

${CAPTION_WRITING_RULES}

必ず次のJSON形式だけで答えてください:
{"literal_translation":"","extended_translation":"","literal_translation_ja":"","extended_translation_ja":"","speaker_emotion":"","scene_summary":"","tags":[{"title":"","title_ja":"","x":0.5,"y":0.5,"description":"","description_ja":"","why_it_matters":"","why_it_matters_ja":""}],"cultural_gap":"","cultural_gap_ja":"","curiosity_hook":"","curiosity_hook_ja":""}
`.trim();

/* ---------- 出力言語の切り替え（2-11） ----------
   表示言語が zh / ko のときは、英日バイリンガルJSONではなく、その言語の
   単一言語JSONを返すよう指示する。en / ja のときは従来の
   EXTENDED_TRANSLATION_PROMPT のまま（二言語JSONの挙動は変えない）。
   表示側（main.js）は主フィールド（_ja でない側）を読むため、zh/ko の
   結果は主フィールドに当該言語のテキストが入る形でそのまま描画できる。 */
const TARGET_LANG_NAMES = { zh: '簡体字中国語', ko: '韓国語' };
const TARGET_LANG_JSON = '{"literal_translation":"","extended_translation":"","speaker_emotion":"","scene_summary":"","tags":[{"title":"","x":0.5,"y":0.5,"description":"","why_it_matters":""}],"cultural_gap":"","curiosity_hook":""}';

function buildTargetLangPrompt(lang) {
  const name = TARGET_LANG_NAMES[lang];
  return `
あなたは「拡張翻訳」エンジンです。入力は (1) 現地の景色・モノを写した画像、(2) 語り手が自分の言葉（日本語）で語ったテキストです。
受け手は${name}を母語とする一般生活者です。Google翻訳やGoogleレンズのような「正確だが無難で退屈な説明」は禁止です。

出力言語: テキストフィールドはすべて${name}で書いてください。日本語版フィールド（_ja サフィックス）は返さないでください。

やること:
1. literal_translation: 語り手の言葉の忠実な${name}訳。言葉がない場合は空文字にする。
2. extended_translation: 感情と文脈が伝わる${name}の字幕（2文以内）。語り手の声の温度を残すこと。ただし下記の【事実の扱い】と【画面に書くこと】を厳守すること。
3. tags: 画像の中のモノ・風景について2〜4個。各タグには、その文化でそれが大切な理由（why_it_matters）を含める。x,y は画像内の位置（0〜1）。
4. cultural_gap: 見えているものについて、受け手が最も驚く点を「1つだけ」選んで書く。国や地域を主語にしない。誤解されやすい点を、日本の側から説明する。問いの形にはしない。
5. curiosity_hook: 見えているものについて、来訪者が次に尋ねたくなる「問い」を1文で。来訪者自身の国や地域の話は聞かない。見えている対象そのものについての具体的な問い（それが何か／どう作られ・使われるか／なぜその形・見た目か）にし、来訪者への問い返しや、地域・国・文化をひとまとめにした比較の問いにしない。
6. speaker_emotion: 語り手の感情を${name}で1語＋短い根拠。言葉がない場合は推定せず、空文字にする。

【事実の扱い（最重要）】
- 事実として書いてよいのは、(a) 語り手の言葉に実際に含まれていること、(b) 画像に実際に写っていること、の2種類だけ。加えて、対象物そのものに関する文化・歴史の一般知識は補ってよい。
- 語り手の個人的な来歴（誰の家か、誰にもらったか、いつ・どこで手に入れたか、家族との思い出など）は、言葉に明示されていない限り絶対に創作しない。一人称のエピソードも作らない。
- 言葉がない場合は、語り手の感情・事情・来歴を推定しない。extended_translation は画像の事実と文化的文脈だけで構成する。
- 受け手の日常との接続は「〜に相当する」「〜のようなものだ」という比喩・例えの形でのみ行い、語り手側の事実として書かない。

${CAPTION_WRITING_RULES}

必ず次のJSON形式だけで答えてください:
${TARGET_LANG_JSON}
`.trim();
}

/**
 * プロンプトを組み立てる純粋関数（単体確認用に公開）。
 * lang が 'zh' / 'ko' のときだけ単一言語プロンプトに切り替わり、
 * それ以外（'en' / 'ja' / 未指定）は従来プロンプトと完全に同一になる。
 */
export function buildPrompt(transcript, lang) {
  const base = (lang === 'zh' || lang === 'ko') ? buildTargetLangPrompt(lang) : EXTENDED_TRANSLATION_PROMPT;
  return `${base}\n\n語り手の言葉（日本語）: ${transcript || '（言葉なし）'}`;
}

/* 木彫り熊の見本のピン位置（写真 assets/demo/bear.jpg の中の 0〜1。左上が 0,0）。
   bear: 熊の体の上 / plant: 左上に吊るした鉢植えの観葉植物の葉 / shoji: 背景の障子 */
export const BEAR_TAG_POS = {
  // 2026-12-08 JOE の写真（720x960 の縦長）に合わせて調整。①熊の胴 ②観葉植物の葉のまとまり（鉢の左上） ③左上の障子
  bear: { x: 0.45, y: 0.55 },
  plant: { x: 0.30, y: 0.25 },
  shoji: { x: 0.12, y: 0.27 },
};

export const MOCK_RESULT = {
  literal_translation: 'This is a carved wooden bear from Hokkaido.',
  // 写真（assets/demo/bear.jpg）に写っているもの（木彫りの熊・障子・観葉植物）だけで書く。年代・産地・由来は書かない
  extended_translation: 'This is a bear carved from wood. It is known as a Hokkaido folk craft. Behind it is a shoji screen, and on the left is a houseplant.',
  literal_translation_ja: 'これは北海道の木彫りの熊です。',
  extended_translation_ja: '木を彫って作った木彫りの熊です。北海道の民芸品として知られています。後ろには障子、左には観葉植物が見えます。',
  literal_translation_zh: '这是北海道的木雕熊。',
  extended_translation_zh: '这是用木头雕成的木雕熊。它作为北海道的民间工艺品而为人所知。后面是障子纸门，左边是观叶植物。',
  literal_translation_ko: '이것은 홋카이도의 나무 곰 조각입니다.',
  extended_translation_ko: '나무를 깎아 만든 나무 곰 조각입니다. 홋카이도의 민예품으로 알려져 있습니다. 뒤로는 쇼지 문이, 왼쪽에는 관엽식물이 보입니다.',
  speaker_emotion: 'matter-of-fact',
  scene_summary: 'A carved wooden bear, with a shoji screen behind it and a houseplant on the left.',
  scene_summary_ja: '木彫りの熊。後ろに障子、左に観葉植物。',
  scene_summary_zh: '一只木雕熊，后面是障子纸门，左边是观叶植物。',
  scene_summary_ko: '나무 곰 조각. 뒤로 쇼지 문, 왼쪽에 관엽식물.',
  // タグは写真（assets/demo/bear.jpg、main.js の DEMO_BEAR_PHOTO）に写っているものだけ。位置は BEAR_TAG_POS
  tags: [
    {
      title: 'Carved wooden bear', title_ja: '木彫りの熊', title_zh: '木雕熊', title_ko: '나무 곰 조각',
      ...BEAR_TAG_POS.bear,
      description: 'A bear figure carved from wood.',
      description_ja: '木を彫って作られた熊の置き物。',
      description_zh: '用木头雕成的熊摆件。',
      description_ko: '나무를 깎아 만든 곰 장식품.',
      why_it_matters: 'Carved bears like this are said to be a Hokkaido folk craft.',
      why_it_matters_ja: 'こうした木彫りの熊は、北海道の民芸品とされる。',
      why_it_matters_zh: '一般认为，这样的木雕熊是北海道的民间工艺品。',
      why_it_matters_ko: '이런 나무 곰은 홋카이도의 민예품으로 알려져 있다.',
    },
    {
      title: 'Houseplant', title_ja: '観葉植物', title_zh: '观叶植物', title_ko: '관엽식물',
      ...BEAR_TAG_POS.plant,
      // ラベルを点の右（葉の高さ。熊の頭 y≈0.40 より上）に出す。上だと③障子のラベルと同じ高さに並んで重なりやすく、
      // 下だと熊の背にかかるため。右なら熊を隠さず、③のラベル（左端寄り）からも離れる。main.js の labelOffset を参照
      label_pos: 'right',
      description: 'A houseplant in a hanging pot, to the upper left of the bear.',
      description_ja: '熊の左上に吊るされた、鉢植えの観葉植物。',
      description_zh: '熊左上方吊着的盆栽观叶植物。',
      description_ko: '곰의 왼쪽 위에 매달린 화분의 관엽식물.',
      // 種類・手入れの方法は写真から決められないので書かない
      why_it_matters: 'Houseplants are often said to be kept to enjoy the green of their leaves. The kind of this plant cannot be told from this photo alone.',
      why_it_matters_ja: '観葉植物は、葉の緑を眺めて楽しむために置かれることが多いとされる。この植物の種類は、この写真だけでは言えない。',
      why_it_matters_zh: '一般认为，观叶植物多是为了欣赏叶子的绿色而摆放的。这株植物的种类，仅凭这张照片无法断定。',
      why_it_matters_ko: '관엽식물은 잎의 초록빛을 보며 즐기기 위해 두는 경우가 많다고 한다. 이 식물의 종류는 이 사진만으로는 말할 수 없다.',
    },
    {
      title: 'Shoji screen', title_ja: '障子', title_zh: '障子纸门', title_ko: '쇼지 문',
      ...BEAR_TAG_POS.shoji,
      description: 'A shoji behind the bear: a sliding panel of paper on a wooden lattice.',
      description_ja: '熊の後ろに見える障子。木の格子に紙を貼った建具。',
      description_zh: '熊身后可以看到障子纸门，是在木格上糊纸的推拉门窗。',
      description_ko: '곰 뒤로 보이는 쇼지 문. 나무 격자에 종이를 바른 미닫이다.',
      why_it_matters: 'The paper is said to let soft light into the room.',
      why_it_matters_ja: '紙を通した柔らかい光が、部屋を明るくするとされる。',
      why_it_matters_zh: '一般认为，透过纸的柔和光线能让房间变亮。',
      why_it_matters_ko: '종이를 통과한 부드러운 빛이 방을 밝힌다고 한다.',
    },
  ],
  cultural_gap: 'The shoji behind the bear is paper on a wooden lattice, used as a door or window. Light through the paper is said to come into the room softly.',
  cultural_gap_ja: '熊の後ろの障子は、木の格子に紙を貼った建具。紙を通した光が、柔らかく部屋に入るとされる。',
  cultural_gap_zh: '熊身后的障子纸门是在木格上糊纸的门窗。一般认为，透过纸的光会柔和地照进房间。',
  cultural_gap_ko: '곰 뒤의 쇼지 문은 나무 격자에 종이를 바른 문이다. 종이를 통과한 빛이 부드럽게 방에 들어온다고 한다.',
  // 写真に写っている熊そのものについての問い（答えは写真から見える姿だけ）。年代・産地は聞かない
  curiosity_hook: 'What pose is this carved bear shown in?',
  curiosity_hook_ja: 'この木彫りの熊は、どんな姿を彫ったものですか？',
  curiosity_hook_zh: '这只木雕熊雕的是什么姿态？',
  curiosity_hook_ko: '이 나무 곰은 어떤 모습을 깎은 것인가요?',
  source: 'mock',
};

/* デモ用の見本。入力の言葉に近いものを選び、どれも当たらなければ木彫り熊に戻す。
   どれも実翻訳ではなく見本なので、表示側は必ず「サンプル結果」と出す。
   直訳は短く、背景は extended 側だけに置く。 */
const DEMO_SAMPLES = [
  {
    id: 'bear',
    keywords: [
      '熊', 'クマ', 'くま', '木彫り', '木彫り熊', '木彫りの熊', '北海道', '八雲', 'アイヌ',
      'bear', 'carving', 'wooden bear', 'wood carving', 'hokkaido', 'yakumo', 'ainu',
      '木雕熊', '木雕', '八云', '阿伊努', '鲑鱼',
      '나무곰', '곰', '목각', '홋카이도', '야쿠모', '아이누', '연어',
    ],
    result: MOCK_RESULT,
  },
  {
    id: 'tea',
    keywords: ['茶道', '抹茶', 'お茶', '茶会', '茶筅', 'matcha', 'tea ceremony'],
    result: {
      literal_translation: 'This is tea. It is used in the Japanese tea ceremony.',
      extended_translation: 'Matcha is whisked, not steeped. The quiet preparation itself is the hospitality.',
      literal_translation_ja: 'これはお茶です。日本の茶道で使います。',
      extended_translation_ja: '抹茶は浸さず、茶筅で点てる。静かな仕込みそのものが、この席のもてなしだ。',
      literal_translation_zh: '这是茶。用于日本的茶道。',
      extended_translation_zh: '抹茶不是泡出来的，而是用茶筅点出来的。安静的准备过程本身，就是这一席的待客之道。',
      literal_translation_ko: '이것은 차입니다. 일본의 다도에서 씁니다.',
      extended_translation_ko: '말차는 우려내지 않고 차선으로 칩니다. 조용히 준비하는 과정 자체가 이 자리의 대접입니다.',
      speaker_emotion: 'calm — the words stay short and unhurried',
      scene_summary: 'A tea bowl and a bamboo whisk on a tatami, with no extra decoration.',
      scene_summary_ja: '畳の上に茶碗と茶筅だけがある。飾りは何もない。',
      scene_summary_zh: '榻榻米上只有茶碗和茶筅，没有任何装饰。',
      scene_summary_ko: '다다미 위의 찻잔과 차선. 장식은 아무것도 없다.',
      tags: [
        {
          title: 'Tea bowl', title_ja: '茶碗', title_zh: '茶碗', title_ko: '찻잔',
          x: 0.36, y: 0.58,
          description: 'A ceramic bowl held in the palm, turned before drinking.',
          description_ja: '手のひらに載せる茶碗。飲む前に回す。',
          description_zh: '放在手掌上的茶碗，喝之前要转一转。',
          description_ko: '손바닥에 올려놓는 찻잔. 마시기 전에 돌린다.',
          why_it_matters: 'The turn keeps the front of the bowl, the side with the design, away from your mouth.',
          why_it_matters_ja: '回すのは、絵のある正面を口から避けるためだ。',
          why_it_matters_zh: '转一转，是为了让画着图案的正面避开嘴。',
          why_it_matters_ko: '돌리는 것은 그림이 있는 정면을 입에서 피하기 위해서다.',
        },
        {
          title: 'Bamboo whisk', title_ja: '茶筅', title_zh: '茶筅', title_ko: '차선',
          x: 0.58, y: 0.42,
          description: 'Fine bamboo tines used to whisk the tea into a froth.',
          description_ja: '先の細い竹で、お茶を泡立つまで点てる。',
          description_zh: '用前端细细的竹丝，把茶点到起泡。',
          description_ko: '끝이 가는 대나무로, 거품이 날 때까지 차를 친다.',
          why_it_matters: 'The sound of the whisk is part of the greeting, not a leftover from cooking.',
          why_it_matters_ja: '茶筅の音は、もてなしの一部だ。料理の残り音ではない。',
          why_it_matters_zh: '茶筅的声音是待客的一部分，不是做菜剩下的声响。',
          why_it_matters_ko: '차선 소리는 대접의 일부다. 요리하다 남은 소리가 아니다.',
        },
      ],
      cultural_gap: 'In a tea gathering the host’s work is meant to look effortless, so guests notice the care only if they slow down.',
      cultural_gap_ja: '茶の席では、もてなす側の手間が見えないのがよいとされる。客は、ゆっくりしたときだけそれに気づく。',
      cultural_gap_zh: '一般认为，在茶席上，待客一方的辛劳最好不被看见。客人只有放慢下来，才会注意到。',
      cultural_gap_ko: '다도 자리에서는 대접하는 쪽의 수고가 보이지 않는 것이 좋다고 여겨진다. 손님은 천천히 있을 때에만 그것을 알아차린다.',
      curiosity_hook: 'How is this matcha whisked?',
      curiosity_hook_ja: 'この抹茶は、どうやって点てるのですか？',
      curiosity_hook_zh: '这碗抹茶是怎么点的？',
      curiosity_hook_ko: '이 말차는 어떻게 치나요?',
      source: 'mock',
    },
  },
  {
    id: 'sushi',
    keywords: ['寿司', 'すし', 'sushi', '握り', 'nigiri', '刺身', 'わさび', 'wasabi'],
    result: {
      literal_translation: 'This is sushi.',
      extended_translation: 'Vinegared rice with fish on top. The fish should be cool, and the rice just warm.',
      literal_translation_ja: 'これは寿司です。',
      extended_translation_ja: '酢飯の上に魚をのせる。魚は冷たく、ご飯は人肌が目安だ。',
      literal_translation_zh: '这是寿司。',
      extended_translation_zh: '在醋饭上放鱼。鱼要凉，米饭以接近体温为宜。',
      literal_translation_ko: '이것은 초밥입니다.',
      extended_translation_ko: '초밥용 밥 위에 생선을 올립니다. 생선은 차갑게, 밥은 사람 체온 정도가 기준입니다.',
      speaker_emotion: 'matter-of-fact',
      scene_summary: 'A few pieces of nigiri on a plain plate.',
      scene_summary_ja: '無地の皿に握りが数貫並んでいる。',
      scene_summary_zh: '素色的盘子上摆着几贯握寿司。',
      scene_summary_ko: '무늬 없는 접시에 놓인 쥔 초밥 몇 점.',
      tags: [
        {
          title: 'Vinegared rice', title_ja: '酢飯', title_zh: '醋饭', title_ko: '초밥용 밥',
          x: 0.4, y: 0.62,
          description: 'Rice seasoned with vinegar, sugar and salt, fanned until it shines.',
          description_ja: '酢・砂糖・塩で味をつけ、うちわであおいでツヤを出す。',
          description_zh: '用醋、糖、盐调味，再用团扇扇出光泽。',
          description_ko: '식초·설탕·소금으로 간을 하고, 부채로 부쳐 윤기를 낸다.',
          why_it_matters: 'The rice is the dish. The fish is the accent on top of it.',
          why_it_matters_ja: '主はご飯で、魚はその上のアクセントだ。',
          why_it_matters_zh: '主角是米饭，鱼是放在上面的点缀。',
          why_it_matters_ko: '주인공은 밥이고, 생선은 그 위를 꾸미는 역할이다.',
        },
        {
          title: 'The topping', title_ja: 'ネタ', title_zh: '寿司料', title_ko: '네타',
          x: 0.64, y: 0.4,
          description: 'A slice of fish laid over the rice, often with a little wasabi between.',
          description_ja: '飯の上に載せる魚の一切れ。間にわさびを少し入れることが多い。',
          description_zh: '放在饭上的一片鱼，中间常常夹一点山葵。',
          description_ko: '밥 위에 올리는 생선 한 점. 사이에 와사비를 조금 넣는 경우가 많다.',
          why_it_matters: 'Wasabi is there for the aroma, not to burn. A large dab hides the fish.',
          why_it_matters_ja: 'わさびは香りのためで、辛さで負けさせるものではない。多く載ると魚が負ける。',
          why_it_matters_zh: '山葵是为了香气，不是用辣味压过鱼。放多了，鱼的味道就被盖住了。',
          why_it_matters_ko: '와사비는 향을 위한 것이지, 매운맛으로 누르려는 것이 아니다. 많이 올리면 생선 맛이 묻힌다.',
        },
      ],
      cultural_gap: 'Soy sauce is for the fish, not for soaking the rice. Dipping the rice side makes the piece fall apart.',
      cultural_gap_ja: '醤油は魚につける。ご飯の側を浸すと、握りがほどける。',
      cultural_gap_zh: '酱油是蘸在鱼上的。用饭的一面去蘸，握寿司就会散开。',
      cultural_gap_ko: '간장은 생선에 찍는다. 밥 쪽을 적시면 초밥이 풀어진다.',
      curiosity_hook: 'What kind of food is this sushi?',
      curiosity_hook_ja: 'この寿司は、どういう食べものですか？',
      curiosity_hook_zh: '这份寿司是什么样的食物？',
      curiosity_hook_ko: '이 초밥은 어떤 음식인가요?',
      source: 'mock',
    },
  },
  {
    id: 'shrine',
    keywords: ['神社', '鳥居', '参拝', 'おみくじ', '賽銭', '御朱印', 'shrine', 'torii'],
    result: {
      literal_translation: 'This is a shrine.',
      extended_translation: 'Under the torii, people walk along the side. The center of the path is left open.',
      literal_translation_ja: 'これは神社です。',
      extended_translation_ja: '鳥居の下では、端を歩く。道の真ん中は空けておく。',
      literal_translation_zh: '这是神社。',
      extended_translation_zh: '在鸟居下面要靠边走。道路的正中间要空出来。',
      literal_translation_ko: '이것은 신사입니다.',
      extended_translation_ko: '도리이 아래에서는 가장자리로 걷습니다. 길 한가운데는 비워 둡니다.',
      speaker_emotion: 'quiet',
      scene_summary: 'A vermilion torii and a gravel path leading inward.',
      scene_summary_ja: '朱の鳥居と、奥へ続く砂利の道。',
      scene_summary_zh: '朱红色的鸟居，和通往深处的砂石路。',
      scene_summary_ko: '주홍색 도리이와 안쪽으로 이어지는 자갈길.',
      tags: [
        {
          title: 'Torii gate', title_ja: '鳥居', title_zh: '鸟居', title_ko: '도리이',
          x: 0.34, y: 0.36,
          description: 'The gate that marks the start of the shrine grounds.',
          description_ja: '境内の入り口を示す門。',
          description_zh: '标示神社境内入口的门。',
          description_ko: '신사 경내의 입구를 나타내는 문.',
          why_it_matters: 'Passing under it is the moment of stepping from the ordinary street into the shrine.',
          why_it_matters_ja: 'くぐるところが、日常の道から境内へ入る境目だ。',
          why_it_matters_zh: '从它下面穿过的地方，就是从日常的道路进入境内的分界。',
          why_it_matters_ko: '그 아래를 지나는 곳이, 일상의 길에서 경내로 들어가는 경계다.',
        },
        {
          title: 'The approach', title_ja: '参道', title_zh: '参道', title_ko: '참배길',
          x: 0.52, y: 0.68,
          description: 'The path from the gate toward the hall.',
          description_ja: '門から社殿へ向かう道。',
          description_zh: '从门口通往社殿的路。',
          description_ko: '문에서 신사 건물로 향하는 길.',
          why_it_matters: 'The middle is left clear as the path of the kami, so visitors use the edges.',
          why_it_matters_ja: '真ん中は神様の通り道として空け、人は端を歩く。',
          why_it_matters_zh: '正中间作为神明通行的路空出来，人走两边。',
          why_it_matters_ko: '한가운데는 신이 지나는 길로 비워 두고, 사람은 가장자리를 걷는다.',
        },
      ],
      cultural_gap: 'A shrine visit is a short greeting — bow, offer a coin, bow again — not a guided tour of the buildings.',
      cultural_gap_ja: '参拝は短い挨拶だ。礼をして銭を入れ、また礼をする。建物の見学が目的ではない。',
      cultural_gap_zh: '参拜是一段简短的问候：行礼，投入钱币，再行礼。目的不是参观建筑。',
      cultural_gap_ko: '참배는 짧은 인사다. 절을 하고 동전을 넣고, 다시 절을 한다. 건물 견학이 목적이 아니다.',
      curiosity_hook: 'What is this torii for?',
      curiosity_hook_ja: 'この鳥居は、何のためにあるのですか？',
      curiosity_hook_zh: '这座鸟居是做什么用的？',
      curiosity_hook_ko: '이 도리이는 무엇을 위해 있나요?',
      source: 'mock',
    },
  },
  {
    id: 'wagashi',
    keywords: ['和菓子', 'wagashi', '団子', 'だんご', '羊羹', '最中', '大福', '練り切り', '煉り切り'],
    result: {
      literal_translation: 'This is a Japanese sweet.',
      extended_translation: 'The shape is made to look like the season. You are meant to see the month before you taste it.',
      literal_translation_ja: 'これは和菓子です。',
      extended_translation_ja: '形は季節を写す。味の前に、今の月が目に入るように作る。',
      literal_translation_zh: '这是和菓子。',
      extended_translation_zh: '形状映照着季节。做的时候，要让人在品尝之前，先看到当下的月份。',
      literal_translation_ko: '이것은 화과자입니다.',
      extended_translation_ko: '모양은 계절을 담습니다. 맛보기 전에 지금이 어느 달인지 눈에 들어오도록 만듭니다.',
      speaker_emotion: 'pleased',
      scene_summary: 'A small sweet on a lacquer plate, shaped like a flower.',
      scene_summary_ja: '花の形をした小さな菓子が、塗りの皿に一つ載っている。',
      scene_summary_zh: '漆盘上放着一块花形的小点心。',
      scene_summary_ko: '옻칠한 접시 위에 놓인, 꽃 모양의 작은 과자 하나.',
      tags: [
        {
          title: 'Seasonal sweet', title_ja: '季節の菓子', title_zh: '季节点心', title_ko: '계절 과자',
          x: 0.42, y: 0.52,
          description: 'A single sweet formed to suggest a flower, a leaf, or the moon.',
          description_ja: '花や葉や月を思わせる形に仕立てた、一つだけの菓子。',
          description_zh: '做成让人联想到花、叶子或月亮的形状，只有一块的点心。',
          description_ko: '꽃이나 잎, 달을 떠올리게 하는 모양으로 빚은 과자 하나.',
          why_it_matters: 'The shop changes the shape with the month, so the sweet is also a calendar.',
          why_it_matters_ja: '店は月ごとに形を変える。菓子が暦の役割もする。',
          why_it_matters_zh: '店家每个月都会换形状，所以点心也起到日历的作用。',
          why_it_matters_ko: '가게는 달마다 모양을 바꾼다. 과자가 달력 역할도 한다.',
        },
        {
          title: 'The plate', title_ja: '取り皿', title_zh: '小盘子', title_ko: '앞접시',
          x: 0.66, y: 0.7,
          description: 'A small dish chosen to set off the color of the sweet.',
          description_ja: '菓子の色が立つように選んだ、小さな皿。',
          description_zh: '为了衬托点心的颜色而挑选的小盘子。',
          description_ko: '과자의 색이 돋보이도록 고른 작은 접시.',
          why_it_matters: 'The plate is part of the presentation. The sweet is not served loose.',
          why_it_matters_ja: '皿も出し方の一部だ。菓子だけをそのまま出さない。',
          why_it_matters_zh: '盘子也是呈现方式的一部分。不会只把点心直接端出来。',
          why_it_matters_ko: '접시도 내는 방식의 일부다. 과자만 그대로 내지 않는다.',
        },
      ],
      cultural_gap: 'These sweets are often barely sweet by comparison with a dessert course. They are eaten with unsweetened tea.',
      cultural_gap_ja: '菓子そのものの甘さは、食後の甘い皿に比べると控えめなことが多い。甘くしないお茶と一緒に食べる。',
      cultural_gap_zh: '和饭后的甜点相比，这种点心本身的甜味往往比较淡。要配不加糖的茶一起吃。',
      cultural_gap_ko: '과자 자체의 단맛은 식후 디저트에 비하면 은은한 경우가 많다. 달게 하지 않은 차와 함께 먹는다.',
      curiosity_hook: 'What kind of sweet is this wagashi?',
      curiosity_hook_ja: 'この和菓子は、どういうお菓子ですか？',
      curiosity_hook_zh: '这块和菓子是什么样的点心？',
      curiosity_hook_ko: '이 화과자는 어떤 과자인가요?',
      source: 'mock',
    },
  },
  {
    id: 'izakaya',
    keywords: ['居酒屋', 'いざかや', 'izakaya', 'お通し', '日本酒', '生ビール'],
    result: {
      literal_translation: 'This is an izakaya menu.',
      extended_translation: 'Dishes are for sharing. A small plate arrives first, before anyone orders, as the sign that the seat is yours.',
      literal_translation_ja: 'これは居酒屋のメニューです。',
      extended_translation_ja: '料理は分けて食べる。頼む前に小さなお皿が出て、席に着いた合図になる。',
      literal_translation_zh: '这是居酒屋的菜单。',
      extended_translation_zh: '菜是大家分着吃的。点菜之前会先上一小碟，表示已经入座。',
      literal_translation_ko: '이것은 이자카야의 메뉴입니다.',
      extended_translation_ko: '요리는 나눠 먹습니다. 주문하기 전에 작은 접시가 먼저 나오며, 자리에 앉았다는 신호가 됩니다.',
      speaker_emotion: 'easy',
      scene_summary: 'A paper menu and a small shared plate on a wooden counter.',
      scene_summary_ja: '木のカウンターに、紙のメニューと取り皿が置いてある。',
      scene_summary_zh: '木制吧台上放着纸质菜单和小盘子。',
      scene_summary_ko: '나무 카운터 위에 놓인 종이 메뉴와 앞접시.',
      tags: [
        {
          title: 'The menu', title_ja: 'メニュー', title_zh: '菜单', title_ko: '메뉴',
          x: 0.3, y: 0.46,
          description: 'A handwritten or printed list of small dishes and drinks.',
          description_ja: '小さな料理と飲み物を書いた、手書きか印刷の品書き。',
          description_zh: '写着小菜和饮品的单子，有手写的，也有印刷的。',
          description_ko: '작은 요리와 음료를 적은, 손글씨나 인쇄된 차림표.',
          why_it_matters: 'Ordering a few small plates, not one main, is the usual way to eat here.',
          why_it_matters_ja: '一品を決め打ちするより、小さい皿を何枚か頼むのがこの店の食べ方だ。',
          why_it_matters_zh: '与其只点定一道菜，不如点几小碟，这是这种店的吃法。',
          why_it_matters_ko: '한 가지 요리만 정해 시키기보다, 작은 접시를 몇 개 시키는 것이 이 가게의 먹는 방식이다.',
        },
        {
          title: 'The first small plate', title_ja: 'お通し（席に着いた合図）', title_zh: '先上的小碟', title_ko: '먼저 나오는 작은 접시',
          x: 0.78, y: 0.58,
          description: 'A small dish brought to the table as soon as you sit, before you order.',
          description_ja: '席に着くと、注文の前に出る小さな一皿。',
          description_zh: '一入座，在点菜之前就端上来的一小碟。',
          description_ko: '자리에 앉으면 주문 전에 나오는 작은 한 접시.',
          why_it_matters: 'It is a seat charge you can eat. Refusing it is unusual, because the kitchen has already made it.',
          why_it_matters_ja: '席料を、食べられる形にしたものだ。厨房が先に出しているので、断るのはまれ。',
          why_it_matters_zh: '这是把座位费做成了能吃的形式。因为厨房已经先端出来了，很少有人拒绝。',
          why_it_matters_ko: '자릿세를 먹을 수 있는 형태로 만든 것이다. 주방이 먼저 내놓기 때문에 거절하는 경우는 드물다.',
        },
      ],
      cultural_gap: 'The first plate is not a free appetizer. Its price is often added as a small seat charge.',
      cultural_gap_ja: '最初の一皿は無料のお通しではない。代金が席料として少額ついていることが多い。',
      cultural_gap_zh: '第一碟并不是免费的小菜。它的费用常常作为少量的座位费算进账里。',
      cultural_gap_ko: '첫 접시는 무료로 나오는 것이 아니다. 그 값이 적은 자릿세로 붙는 경우가 많다.',
      curiosity_hook: 'What is this small dish that comes out first, right after sitting down?',
      curiosity_hook_ja: '席に着くと先に出てくるこの小皿は、何ですか？',
      curiosity_hook_zh: '一坐下就先端上来的这个小碟，是什么？',
      curiosity_hook_ko: '자리에 앉으면 먼저 나오는 이 작은 접시는 무엇인가요?',
      source: 'mock',
    },
  },
];

/**
 * 入力文に含まれる語がいちばん多い見本を返す。どれも当たらなければ木彫り熊。
 * 返るのは見本データそのもの（複製しない）。呼び出し側で source を上書きする。
 * @param {string} transcript
 * @returns {{id:string, result:object}}
 */
export function pickDemoSample(transcript) {
  const text = String(transcript || '').toLowerCase();
  let best = null;
  let bestScore = 0;
  for (const sample of DEMO_SAMPLES) {
    let score = 0;
    for (const kw of sample.keywords) {
      if (kw && text.includes(String(kw).toLowerCase())) score += String(kw).length;
    }
    if (score > bestScore) { best = sample; bestScore = score; }
  }
  const chosen = bestScore > 0 && best ? best : DEMO_SAMPLES[0];
  return { id: chosen.id, result: chosen.result };
}

// thinking 制御は世代ごとに片方だけを送る（両方送る／違う世代のものを送ると 400）。
function thinkingConfigFor(model) {
  if (model.includes('2.5')) return { thinkingBudget: 0 }; // Gemini 2.5 系
  if (model.startsWith('gemini-3') || model === 'gemini-flash-latest') return { thinkingLevel: 'minimal' }; // Gemini 3 系
  return { thinkingLevel: 'minimal' }; // 未知のモデルは現行世代（3系）側に倒す
}

async function callModel(model, key, parts, timeoutMs) {
  const body = {
    contents: [{ role: 'user', parts }],
    generationConfig: { responseMimeType: 'application/json', maxOutputTokens: 3200, thinkingConfig: thinkingConfigFor(model) },
  };
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetch(`${API_BASE}/${model}:generateContent?key=${encodeURIComponent(key)}`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
      signal: ctrl.signal,
    });
    if (!res.ok) {
      let detail = '';
      try {
        const ej = (await res.json())?.error;
        detail = ej?.message || '';
        // 400 の message は「Request contains an invalid argument.」だけで項目名を含まないため、
        // details 側の fieldViolations があれば併記して原因項目が分かるようにする
        const fv = (ej?.details || []).flatMap((d) => d.fieldViolations || []).map((v) => `${v.field}: ${v.description}`).join('; ');
        if (fv) detail += ` [${fv}]`;
      } catch { /* noop */ }
      const err = new Error(`Gemini API error: ${res.status} ${detail}`);
      err.status = res.status;
      throw err;
    }
    const data = await res.json();
    const raw = data?.candidates?.[0]?.content?.parts?.[0]?.text ?? '';
    const parsed = JSON.parse(raw);
    parsed.source = `gemini (${model})`;
    return parsed;
  } catch (err) {
    if (err.name === 'AbortError') {
      const e = new Error(`Gemini timeout: ${model} (${timeoutMs}ms)`);
      e.timeout = true;
      throw e;
    }
    throw err;
  } finally {
    clearTimeout(timer);
  }
}

/**
 * @param {{mimeType:string, data:string}} frame Base64フレーム
 * @param {string} transcript 語り手の言葉
 * @param {{lang?:string}} [options] 出力言語（'zh'/'ko' で単一言語出力に切替。
 *        'en'/'ja'/未指定は従来の英日バイリンガルJSON）
 * @returns {Promise<object>} 拡張翻訳JSON
 */
export async function extendedTranslate(frame, transcript, options) {
  const key = getApiKey();
  // B-9: キー未設定のときモックを本物の結果らしく返さない。
  // デモ表示は main.js 側で「デモデータで試す」が明示選択された場合のみ行う。
  if (!key) throw apiKeyRequiredError();
  const parts = [
    { text: buildPrompt(transcript, options && options.lang) },
  ];
  // 写真もカメラ映像も無いとき（テキストだけ・音声だけ）は画像を付けない。
  // 空の inline_data を送ると API が拒否するため。カメラ・写真ありの経路は従来どおり画像を付ける。
  if (frame && frame.data) {
    parts.push({ inline_data: { mime_type: frame.mimeType || 'image/jpeg', data: frame.data } });
  }
  // 毎回 lite-first の順序で先頭から試す（HowLink の saveModel:false と同じ考え方）。
  // 成功したモデルは MODEL_STORAGE に「記録」だけし、次回の開始モデルには使わない
  // （重いモデルが保存されていると、毎回そのモデルから始まって遅くなるため）。
  const deadline = Date.now() + OVERALL_DEADLINE_MS;
  let lastError = null;
  for (let i = 0; i < MODEL_CANDIDATES.length; i++) {
    const remain = deadline - Date.now();
    if (remain <= 0) break;
    const model = MODEL_CANDIDATES[i];
    try {
      const out = await callModel(model, key, parts, Math.min(MODEL_TIMEOUTS_MS[i], remain));
      try { localStorage.setItem(MODEL_STORAGE, model); } catch (e) { /* 記録できなくても結果は返す */ }
      return out;
    } catch (err) {
      lastError = err;
      if (err.timeout) continue;
      // 400 も次へ: モデルごとのパラメータ仕様差（thinkingConfig 等）で 400 になっても、
      // 他のモデルなら通ることがあるため、1モデルの 400 で全体を落とさない。
      if (![400, 404, 429, 503].includes(err.status)) throw err;
    }
  }
  throw lastError || new Error('拡張翻訳がタイムアウトしました');
}
