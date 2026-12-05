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

export function getApiKey() { return localStorage.getItem(KEY_STORAGE) || ''; }
export function hasApiKey() { return !!getApiKey(); }
// キー未設定でAI生成が呼ばれたことを示すエラー（B-9 キーレス分離）。
// 呼び出し側はこれを「AI生成は追加機能で、キーが必要」という案内に変える。
// 登録スポットの表示はこのエラーの対象外（キーに依存しない）。
export function apiKeyRequiredError() {
  const e = new Error('APIキー未設定のため、AI生成は利用できません');
  e.code = 'API_KEY_REQUIRED';
  return e;
}
export function setApiKey(k) { localStorage.setItem(KEY_STORAGE, k); localStorage.removeItem(MODEL_STORAGE); }

/* 字幕・タグ・「なぜ大切か」・好奇心フックに共通。en/ja と zh/ko の両方のプロンプトに入れる。 */
const CAPTION_WRITING_RULES = `
【画面に書くこと】
- 見えているものを書く。
- 店や店主の意図、客層（常連、隠れ家など）、雰囲気を事実として言い切らない。この店のメニューに何があるかも、写真から確認できない限り断定しない。
- 一般的な習慣は「一般的に」や「〜とされる」のようにぼかして書く。
- 文化全体や東西の比較はしない。
- curiosity_hook は、見えているものについて来訪者が尋ねる問いにする。来訪者自身の国や地域について尋ねない。
- curiosity_hook は、見えている対象そのものについての具体的な問いにする。許すのは、それが何か／どう作られ・使われるか／なぜその形・見た目なのか、の3種類だけ。
- curiosity_hook を来訪者に問い返す形（「あなたの〜では」「あなたは〜しますか」「your」「you」「你」「당신」など）にしない。
- curiosity_hook を、地域・国・文化をひとまとめにした比較の問い（「あなたの地域のカフェでは」「西洋では／日本では」「海外では」）にしない。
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
4. cultural_gap: 見えているものについて、受け手が最も驚く点を「1つだけ」選んで書く。広い東西比較にはしない。問いの形にはしない。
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
4. cultural_gap: 見えているものについて、受け手が最も驚く点を「1つだけ」選んで書く。広い東西比較にはしない。問いの形にはしない。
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

export const MOCK_RESULT = {
  literal_translation: 'This is a carved wooden bear from Hokkaido.',
  extended_translation: 'The town of Yakumo in the 1920s is considered one of the starting points of Hokkaido’s carved-bear souvenirs. The salmon-in-mouth pose became the classic only after World War II.',
  literal_translation_ja: 'これは北海道の木彫りの熊です。',
  extended_translation_ja: '木彫り熊の土産は、1920年代の八雲町が始まりの一つとされる。鮭をくわえた姿が定番になったのは戦後のこと。',
  literal_translation_zh: '这是北海道的木雕熊。',
  extended_translation_zh: '1920年代的八云町，被认为是木雕熊伴手礼的起源地之一。衔着鲑鱼的姿态成为经典，则是二战以后的事。',
  literal_translation_ko: '이것은 홋카이도의 나무 곰 조각입니다.',
  extended_translation_ko: '1920년대의 야쿠모 마을은 나무 곰 기념품이 시작된 곳 가운데 하나로 알려져 있습니다. 연어를 문 모습이 대표적인 형태로 자리 잡은 것은 제2차 세계대전 이후의 일입니다.',
  speaker_emotion: 'matter-of-fact',
  scene_summary: 'A small wooden bear with a salmon in its mouth, the kind sold as a Hokkaido souvenir.',
  scene_summary_ja: '口に鮭をくわえた、小さな木彫りの熊。北海道の土産でよく見る形。',
  scene_summary_zh: '嘴里衔着鲑鱼的小木雕熊，是北海道常见的伴手礼样子。',
  scene_summary_ko: '입에 연어를 문 작은 나무 곰. 홋카이도 기념품에서 흔한 형태.',
  tags: [
    {
      title: 'Salmon in the mouth', title_ja: '鮭をくわえた姿', title_zh: '衔着鲑鱼的姿态', title_ko: '연어를 문 모습',
      x: 0.34, y: 0.46,
      description: 'The pose most people picture for this souvenir: a bear holding a salmon.',
      description_ja: 'この土産でいちばん見かけるポーズ。熊が鮭をくわえている。',
      description_zh: '这种伴手礼最常见的姿态：熊衔着一条鲑鱼。',
      description_ko: '이 기념품에서 가장 흔한 자세. 곰이 연어를 물고 있다.',
      why_it_matters: 'The salmon made the carving readable at a glance as a Hokkaido bear.',
      why_it_matters_ja: '鮭があるので、一目で北海道の熊だと分かる。',
      why_it_matters_zh: '有了鲑鱼，一眼就能看出这是北海道的熊。',
      why_it_matters_ko: '연어가 있어서, 한눈에 홋카이도의 곰으로 보인다.',
    },
    {
      title: 'Carved-bear souvenir', title_ja: '木彫り熊の土産', title_zh: '木雕熊伴手礼', title_ko: '나무 곰 기념품',
      x: 0.76, y: 0.62,
      description: 'In Yakumo, said to be one of the places it began, the bears are said to have been carved by farmers as winter work.',
      description_ja: '始まりの一つとされる八雲では、農家の冬の副業として彫られた。',
      description_zh: '在被认为是起源地之一的八云，据说雕熊是农家冬天的副业。',
      description_ko: '시작된 곳 가운데 하나로 알려진 야쿠모에서는 농가가 겨울 부업으로 깎았다고 알려져 있다.',
      why_it_matters: 'Handwork like this helped make the bear a familiar Hokkaido souvenir.',
      why_it_matters_ja: 'こうした手仕事が、熊を北海道のおなじみの土産にしていった。',
      why_it_matters_zh: '这样的手工活，让熊渐渐成了北海道常见的伴手礼。',
      why_it_matters_ko: '이런 손일이 곰을 홋카이도의 친숙한 기념품으로 만들어 갔다.',
    },
  ],
  cultural_gap: 'A bear holding a salmon is easily taken for an age-old design. It is thought to have become the standard souvenir only after World War II.',
  cultural_gap_ja: '鮭をくわえた熊は、大昔からの形だと思い込みやすい。土産の定番になったのは、戦後のこととされる。',
  cultural_gap_zh: '衔着鲑鱼的熊，容易被当成自古就有的样子。一般认为，它成为伴手礼的经典是在二战以后。',
  cultural_gap_ko: '연어를 문 곰은 아주 오래된 형태로 여기기 쉽다. 기념품의 대표적인 모습이 된 것은 제2차 세계대전 이후로 알려져 있다.',
  curiosity_hook: 'When and where did carved bears like this one begin to be made?',
  curiosity_hook_ja: 'この木彫りの熊は、いつ頃、どこで作られ始めたのですか？',
  curiosity_hook_zh: '这只木雕熊，大约是什么时候、在哪里开始做的？',
  curiosity_hook_ko: '이 나무 곰은 언제쯤, 어디에서 만들기 시작했나요?',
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
      speaker_emotion: 'calm — the words stay short and unhurried',
      scene_summary: 'A tea bowl and a bamboo whisk on a tatami, with no extra decoration.',
      scene_summary_ja: '畳の上に茶碗と茶筅だけがある。飾りは何もない。',
      tags: [
        { title: 'Tea bowl', title_ja: '茶碗', x: 0.36, y: 0.58, description: 'A ceramic bowl held in the palm, turned before drinking.', description_ja: '手のひらに載せる茶碗。飲む前に回す。', why_it_matters: 'The turn keeps the front of the bowl, the side with the design, away from your mouth.', why_it_matters_ja: '回すのは、絵のある正面を口から避けるためだ。' },
        { title: 'Bamboo whisk', title_ja: '茶筅', x: 0.58, y: 0.42, description: 'Fine bamboo tines used to whisk the tea into a froth.', description_ja: '先の細い竹で、お茶を泡立つまで点てる。', why_it_matters: 'The sound of the whisk is part of the greeting, not a leftover from cooking.', why_it_matters_ja: '茶筅の音は、もてなしの一部だ。料理の残り音ではない。' },
      ],
      cultural_gap: 'In a tea gathering the host’s work is meant to look effortless, so guests notice the care only if they slow down.',
      cultural_gap_ja: '茶の席では、もてなす側の手間が見えないのがよいとされる。客は、ゆっくりしたときだけそれに気づく。',
      curiosity_hook: 'How is this matcha whisked?',
      curiosity_hook_ja: 'この抹茶は、どうやって点てるのですか？',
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
      speaker_emotion: 'matter-of-fact',
      scene_summary: 'A few pieces of nigiri on a plain plate.',
      scene_summary_ja: '無地の皿に握りが数貫並んでいる。',
      tags: [
        { title: 'Vinegared rice', title_ja: '酢飯', x: 0.4, y: 0.62, description: 'Rice seasoned with vinegar, sugar and salt, fanned until it shines.', description_ja: '酢・砂糖・塩で味をつけ、うちわであおいでツヤを出す。', why_it_matters: 'The rice is the dish. The fish is the accent on top of it.', why_it_matters_ja: '主はご飯で、魚はその上のアクセントだ。' },
        { title: 'The topping', title_ja: 'ネタ', x: 0.64, y: 0.4, description: 'A slice of fish laid over the rice, often with a little wasabi between.', description_ja: '飯の上に載せる魚の一切れ。間にわさびを少し入れることが多い。', why_it_matters: 'Wasabi is there for the aroma, not to burn. A large dab hides the fish.', why_it_matters_ja: 'わさびは香りのためで、辛さで負けさせるものではない。多く載ると魚が負ける。' },
      ],
      cultural_gap: 'Soy sauce is for the fish, not for soaking the rice. Dipping the rice side makes the piece fall apart.',
      cultural_gap_ja: '醤油は魚につける。ご飯の側を浸すと、握りがほどける。',
      curiosity_hook: 'What kind of food is this sushi?',
      curiosity_hook_ja: 'この寿司は、どういう食べものですか？',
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
      speaker_emotion: 'quiet',
      scene_summary: 'A vermilion torii and a gravel path leading inward.',
      scene_summary_ja: '朱の鳥居と、奥へ続く砂利の道。',
      tags: [
        { title: 'Torii gate', title_ja: '鳥居', x: 0.34, y: 0.36, description: 'The gate that marks the start of the shrine grounds.', description_ja: '境内の入り口を示す門。', why_it_matters: 'Passing under it is the moment of stepping from the ordinary street into the shrine.', why_it_matters_ja: 'くぐるところが、日常の道から境内へ入る境目だ。' },
        { title: 'The approach', title_ja: '参道', x: 0.52, y: 0.68, description: 'The path from the gate toward the hall.', description_ja: '門から社殿へ向かう道。', why_it_matters: 'The middle is left clear as the path of the kami, so visitors use the edges.', why_it_matters_ja: '真ん中は神様の通り道として空け、人は端を歩く。' },
      ],
      cultural_gap: 'A shrine visit is a short greeting — bow, offer a coin, bow again — not a guided tour of the buildings.',
      cultural_gap_ja: '参拝は短い挨拶だ。礼をして銭を入れ、また礼をする。建物の見学が目的ではない。',
      curiosity_hook: 'What is this torii for?',
      curiosity_hook_ja: 'この鳥居は、何のためにあるのですか？',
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
      speaker_emotion: 'pleased',
      scene_summary: 'A small sweet on a lacquer plate, shaped like a flower.',
      scene_summary_ja: '花の形をした小さな菓子が、塗りの皿に一つ載っている。',
      tags: [
        { title: 'Seasonal sweet', title_ja: '季節の菓子', x: 0.42, y: 0.52, description: 'A single sweet formed to suggest a flower, a leaf, or the moon.', description_ja: '花や葉や月を思わせる形に仕立てた、一つだけの菓子。', why_it_matters: 'The shop changes the shape with the month, so the sweet is also a calendar.', why_it_matters_ja: '店は月ごとに形を変える。菓子が暦の役割もする。' },
        { title: 'The plate', title_ja: '取り皿', x: 0.66, y: 0.7, description: 'A small dish chosen to set off the color of the sweet.', description_ja: '菓子の色が立つように選んだ、小さな皿。', why_it_matters: 'The plate is part of the presentation. The sweet is not served loose.', why_it_matters_ja: '皿も出し方の一部だ。菓子だけをそのまま出さない。' },
      ],
      cultural_gap: 'These sweets are often barely sweet by comparison with a dessert course. They are eaten with unsweetened tea.',
      cultural_gap_ja: '菓子そのものの甘さは、食後の甘い皿に比べると控えめなことが多い。甘くしないお茶と一緒に食べる。',
      curiosity_hook: 'What kind of sweet is this wagashi?',
      curiosity_hook_ja: 'この和菓子は、どういうお菓子ですか？',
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
      speaker_emotion: 'easy',
      scene_summary: 'A paper menu and a small shared plate on a wooden counter.',
      scene_summary_ja: '木のカウンターに、紙のメニューと取り皿が置いてある。',
      tags: [
        { title: 'The menu', title_ja: 'メニュー', x: 0.3, y: 0.46, description: 'A handwritten or printed list of small dishes and drinks.', description_ja: '小さな料理と飲み物を書いた、手書きか印刷の品書き。', why_it_matters: 'Ordering a few small plates, not one main, is the usual way to eat here.', why_it_matters_ja: '一品を決め打ちするより、小さい皿を何枚か頼むのがこの店の食べ方だ。' },
        { title: 'The first small plate', title_ja: 'お通し（席に着いた合図）', x: 0.78, y: 0.58, description: 'A small dish brought to the table as soon as you sit, before you order.', description_ja: '席に着くと、注文の前に出る小さな一皿。', why_it_matters: 'It is a seat charge you can eat. Refusing it is unusual, because the kitchen has already made it.', why_it_matters_ja: '席料を、食べられる形にしたものだ。厨房が先に出しているので、断るのはまれ。' },
      ],
      cultural_gap: 'The first plate is not a free appetizer. Its price is often added as a small seat charge.',
      cultural_gap_ja: '最初の一皿は無料のお通しではない。代金が席料として少額ついていることが多い。',
      curiosity_hook: 'What is this small dish that comes out first, right after sitting down?',
      curiosity_hook_ja: '席に着くと先に出てくるこの小皿は、何ですか？',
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
      localStorage.setItem(MODEL_STORAGE, model);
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
