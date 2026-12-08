/**
 * 「見たものを聞く／深掘り」の質問エンジン。
 * 移植元は culture-lens-v3 と extended-translation-window-v2 の askAboutScene
 * （両リポジトリの engine/translate-engine.js は同一）。
 *
 * 変えたところ:
 * - 回答とチップは en / ja。zh / ko の画面では英語に倒す（チップのキーは後から足せる）。
 * - next_questions は最大3件。旧来の next_question 1件も読む。
 * - 登録スポットの内容を根拠として優先し、grounding で出典を分ける。
 * - 段数は最大3。2段目以降は画像を付けない。
 * - 画像は長辺約1024px。中継しても保存しない（呼び出し側もログに出さない）。
 * - デモは source: 'demo' の例示で、本物のモデル回答のふりをしない。
 * - キーが無い直接呼び出しは API_KEY_REQUIRED（B-9）。モックを本物として返さない。
 */
(function (global) {
  'use strict';

  var API_BASE = 'https://generativelanguage.googleapis.com/v1beta/models';
  var MODEL_CANDIDATES = [
    'gemini-3.5-flash-lite',
    'gemini-3.5-flash',
    'gemini-3-flash-preview',
    'gemini-flash-latest',
    'gemini-2.5-flash',
  ];
  var MODEL_TIMEOUTS_MS = [8000, 8000, 6000, 5000, 5000];
  var OVERALL_DEADLINE_MS = 20000;
  var MAX_OUT = 1024;
  var KEY_STORAGE = 'etw_gemini_api_key';
  var LONG_EDGE = 1024;

  var QUESTION_PROMPT = [
    'あなたは「CultureLens」の質問エンジンです。使い手は、見慣れない土地にいる観光客で、カメラに映っている物や景色、または拡張翻訳の結果について質問します。',
    '',
    '答えを通して、次の3つを生んでください:',
    '- 親近感: その物や文化の背景にある、人間としての普遍的な感情に触れる',
    '- 安心感: それが何なのか、どう使うのか、その場でどう振る舞えばよいかを具体的に伝える',
    '- 好奇心: 直訳では得られない繋がりを1つ示し、次の質問を誘う',
    '',
    'やること:',
    '1. answer: 英語の答え（2〜4文）。',
    '2. answer_ja: 自然な日本語の答え（2〜4文）。',
    '3. next_questions: 来訪者が、見ている物やその文脈について次に聞きたくなる短い質問を2〜3個。各要素は {"q":"英語","q_ja":"日本語"}。いまの答えと繋がっていること。来訪者の国や地域は聞かない。各質問は、見ている対象そのものについて、それが何か／どう作られ・使われるか／なぜその形・見た目か、のいずれかを具体的に尋ねる。',
    '4. grounding: "registered"（登録情報だけで足りた）/ "ai"（登録情報を使っていない、または登録情報が無い）/ "both"（登録情報を優先し、一般知識や画像で補った）。',
    '5. scene_note: 画像に写っているものの短い説明（1〜2文）。深掘りで画像を再送しないときの文脈にする。画像が無いときは空文字。',
    '',
    '【事実の扱い】',
    '- 登録情報があるときは、それを答えの根拠として最優先する。価格・アレルゲン・営業情報は登録情報に書かれている値だけを使い、推測しない。',
    '- 登録情報に無いことは、一般知識や画像からの補足として分けて書く。そのときは grounding を "both" か "ai" にする。',
    '- 画像に写っていないこと、質問や文脈に無いことを事実として断定しない。物の個人的な来歴は創作しない。',
    '- 店主や店の意図、この店のメニューや料理名を、画像に見えない事実として書かない。「美味しく食べてほしい」「おもてなしの心」「焼き鳥や揚げ物」のように、この店がそうしているとは述べない。',
    '- 一般的な習慣は「一般的に」「〜とされる」と留め、画像に見えることと分ける。答えの言語が英語・中国語・韓国語でも同じ留保にする。',
    '- 答えを質問で終えない。来訪者へ問い返さない。',
    '- 一般知識で答えるときは「一般的には」と分かる言い方にする。',
    '- 最初の文で、聞かれた質問に答える。',
    '- 画面の字幕・拡張翻訳や、直前の回答を、文ごとそのまま書き写さない。',
    '- 国や地域を主語にしない。誤解されやすい点を、日本の側から説明する。「西洋の秋の装飾がイベントに偏りがちなのに対し、日本のディスプレイは」のような対比は書かない。日本での習慣はそれだけで述べ、「一般的に」「〜とされる」と留める。',
    '- 次の質問は、来訪者が見ている物について来訪者の側から聞く形にする。来訪者自身の国や地域は聞かない。「あなたの地域では」「in your region」「在你的国家」「당신의 지역에서는」のように相手の地元へ問い返さない。',
    '- 次の質問は、見ている対象そのものについて、それが何か／どう作られ・使われるか／なぜその形・見た目か、のいずれかを具体的に尋ねる。来訪者への問い返し、来訪者の国・地域・文化の話、地域・国・文化をひとまとめにした比較の問い（「西洋では」「海外では」「in the West」「在西方」「서양에서는」など）、ほかの国や外国の人を引き合いに出す問い（「お国では」「海外でも買えますか」「Do foreigners like this?」「你们当地有类似的吗？」「다른 나라에도 있나요?」など）は出さない。日本語・英語・中国語・韓国語のどれでも同じ。',
    '- ここまでの規則は、答えと次の質問が日本語・英語・中国語・韓国語のどれでも同じように適用する。',
    '',
    '必ず次のJSONだけを返す:',
    '{"answer":"","answer_ja":"","next_questions":[{"q":"","q_ja":""}],"grounding":"ai","scene_note":""}',
  ].join('\n');

  function getApiKey() {
    try { return (global.localStorage && localStorage.getItem(KEY_STORAGE)) || ''; } catch (e) { return ''; }
  }

  function answerLang(lang) {
    return lang === 'ja' ? 'ja' : 'en';
  }

  function downscaleDimensions(width, height, longEdge) {
    var edge = longEdge || LONG_EDGE;
    var w = Number(width) || 0;
    var h = Number(height) || 0;
    var long = Math.max(w, h);
    if (!long || long <= edge) return { width: w, height: h, scale: 1 };
    var scale = edge / long;
    return { width: Math.max(1, Math.round(w * scale)), height: Math.max(1, Math.round(h * scale)), scale: scale };
  }

  function buildRegisteredText(spot) {
    if (!spot || !spot.content) return '';
    var lines = ['【登録情報（最優先の根拠。価格・アレルゲンはここに書かれた値だけを使い、推測しない）】'];
    ['ja', 'en'].forEach(function (lang) {
      var c = spot.content[lang];
      if (!c) return;
      lines.push('[' + lang + '] ' + (c.title || ''));
      if (c.extended_translation) lines.push(c.extended_translation);
      if (c.literal_translation) lines.push(c.literal_translation);
      (c.tags || []).forEach(function (tag) {
        lines.push('- ' + (tag.title || '') + ': ' + (tag.description || '') + ' / ' + (tag.why_it_matters || ''));
      });
      if (c.cultural_gap) lines.push(c.cultural_gap);
      if (c.curiosity_hook) lines.push(c.curiosity_hook);
    });
    if (spot.practical) {
      try { lines.push('practical: ' + JSON.stringify(spot.practical)); } catch (e) { /* 実務情報は無くても質問は続けられる */ }
    }
    return lines.join('\n');
  }

  function buildAskParts(opts) {
    opts = opts || {};
    var depth = Math.max(1, Number(opts.depth) || 1);
    var lang = answerLang(opts.lang);
    var registeredText = opts.registeredText || '';
    var blocks = [QUESTION_PROMPT];
    if (registeredText) blocks.push(registeredText);
    else blocks.push('【登録情報】なし。grounding は "ai" にすること。');
    if (opts.contextText) blocks.push('【文脈：拡張翻訳の結果】\n' + opts.contextText);
    if (depth >= 2) {
      blocks.push('【深掘り ' + depth + '段目】画像は再送しない。最初の画像から得ている次の文脈と、これまでの質問だけを使うこと。\n' + (opts.priorText || '（前のやりとりは短い）'));
    }
    blocks.push('【答えの主言語】' + (lang === 'ja' ? '日本語。answer_ja を来訪者向けの本文にし、answer は英語にする。' : '英語。answer を来訪者向けの本文にし、answer_ja は日本語にする。'));
    if (opts.lang && opts.lang !== 'ja' && opts.lang !== 'en') {
      blocks.push('来訪者の画面言語は ' + opts.lang + ' だが、今回の回答は英語で書く。');
    }
    blocks.push('【質問】\n' + (opts.question || ''));
    var parts = [{ text: blocks.join('\n\n') }];
    var frame = opts.frame;
    if (depth < 2 && frame && frame.data) {
      parts.push({ inline_data: { mime_type: frame.mimeType || 'image/jpeg', data: frame.data } });
    }
    return { parts: parts, depth: depth, answerLang: lang, hadRegistered: !!registeredText };
  }

  function pushChip(chips, q, qJa, qZh, qKo, cap) {
    if (chips.length >= (cap || 3)) return;
    var en = (q || '').trim();
    var ja = (qJa || '').trim();
    var zh = (qZh || '').trim();
    var ko = (qKo || '').trim();
    if (!en && !ja && !zh && !ko) return;
    chips.push({ q: en || ja || zh || ko, q_ja: ja || en, q_zh: zh || en, q_ko: ko || en });
  }

  /* ---------- 来訪者への問い返し・地域まとめの質問を落とすガード ----------
     プロンプトで禁じても出てしまったものを、表示の前に落とす（または対象についての安全な問いに置き換える）。
     方針（2026-12 改訂）:
     - 落とすのは「明らかな文の形」だけ。単語の一致では落とさない（良い質問を落とすほうが害が大きい）。
       例: in your country／where you live／Where are you from?／compared to Western …／in the West,／Western countries／
           あなたの国では／お住まいの地域では／欧米と比べて／西洋では／日本と海外の違い／
           你们国家／你们那里／和西方相比／在西方／당신 나라에서는／당신의 나라／서양에서는／서양과 비교하면。
     - 判定は言語ごと。isVisitorDirected(text, lang) は lang のパターンだけを使う。
       lang を省いたときは文字の種類から1言語を推定する（ハングル→ko、かな→ja、漢字のみ→zh、それ以外→en）。
       zh の一致で ja/en の文を落とすことはしない。
     - 曖昧なもの（お国では／海外でも買えますか／Do foreigners like this? 等）はここでは扱わず、
       AI への指示（プロンプト）と人が確かめた問いの文で防ぐ。
     - 全角アポストロフィ ’ は半角 ' に揃えてから判定する。
     - 古い iOS Safari（16.4 未満）で読み込めなくなるため、後読み（後ろを見る否定・肯定の条件）は使わない。 */
  var VISITOR_PATTERNS = {
    ja: [
      // 呼びかけ語＋の＋国・地域（あなたの国では／お客様の地元にも／君の国では）
      /(?:あなた|貴方|皆さん|みなさん|お客様|お客さん|(?:^|[^一-龥々])君|きみ)(?:たち|方|がた)?の(?:お住まいの|住む|住んでいる|暮らす|育った|生まれた)?(?:国|お国|地域|地元|故郷|ふるさと|母国|祖国|街|町|地方|出身地|文化)/,
      /(?:あなた|貴方|皆さん|みなさん)(?:たち|方|がた)?が(?:住む|住んでいる|暮らす|暮らしている|育った|生まれた)(?:国|地域|街|町|ところ|場所)/,
      /お住まいの(?:地域|国|街|町|地方|ところ|場所)/,
      /ご出身の(?:国|地域)/,
      // まとめた比較（欧米と比べて／西洋では／日本と海外の違い）
      /(?:欧米|西洋|西欧|東洋|海外|外国|諸外国)(?:と|に)(?:比べ|比較|くらべ)/,
      /(?:欧米|西洋|西欧|東洋|海外|外国|諸外国|アジア|ヨーロッパ)では/,
      /(?:日本|東洋|西洋|欧米|アジア)(?:と|や)(?:西洋|東洋|欧米|西欧|海外|外国|アジア|日本)(?:では|とで|の(?:違い|差|比較)|を比べ|で(?:は|どう|違))/,
    ],
    en: [
      /\byour\s+(?:own\s+)?(?:country|countries|home\s*country|home\s*town|hometown|homeland|native\s+country|region|culture|city|town|part of the world)\b/i,
      /\bwhere\s+(?:you\s+(?:live|come from|grew up|are from)|you're\s+from|are\s+you\s+from|do\s+you\s+(?:live|come from))\b/i,
      /\b[Ii]n the (?:West|East|Western world|Eastern world)\s*(?:[,?.!]|$)/,
      /\b(?:compared (?:to|with)|different from|unlike|versus|vs\.?)\s+(?:the\s+)?(?:West|Western|Westerners|Europe|European|abroad|overseas|other countries)\b/,
      /\b(?:than|compared (?:to|with))\s+(?:abroad|overseas|in the West|in other countries)\b/,
      /\bWestern (?:countries|nations|world|cultures?|societies|people)\b/,
      /\bWesterners\b/,
      /\b(?:East and West|West and East|Eastern and Western|Western and Eastern)\b/,
    ],
    zh: [
      /(?:你|您)们?的?(?:国家|祖国|家乡|故乡|老家)/,
      /(?:你|您)们?(?:那里|那边|那儿)/,
      /(?:你|您)们?的(?:地区|城市|文化)/,
      /(?:你|您)们?(?:所在|居住|生活|住)的?(?:地区|城市|国家)/,
      /(?:和|与|跟|同|比)(?:西方|东方|欧美|国外|海外|外国)(?:相比|比较|比起来|对比|的(?:区别|差别|不同)|有什么不同)/,
      /在(?:西方|东方|欧美)(?:[，,、。？?]|也|是|会|有|人们?|呢|怎么|如何|一般|通常|国家)/,
      /(?:西方|欧美)(?:国家|人|各国|社会)/,
      /(?:^|[^这那个些买卖])东西方(?:的|之间|文化|差异|比较|相比|对比)/,
      /(?:欧美|西方|东方|国外|海外|外国)(?:和|与|跟)(?:日本|中国|亚洲|东方|西方)/,
      /(?:日本|中国|亚洲)(?:和|与|跟)(?:西方|欧美|国外|海外|外国)(?:的(?:区别|不同|差别)|有什么|相比|比较)/,
    ],
    ko: [
      /(?:당신|여러분|그대|고객님|귀하)(?:의)?\s*(?:나라|국가|지역|고향|고장|동네|문화|도시)/,
      /(?:^|[^가-힣])너(?:희(?:들)?)?의\s*(?:나라|국가|지역|고향|고장|동네|문화|도시)/,
      /(?:당신|여러분|너희(?:들)?)(?:이|가)?\s*(?:사는|살고 있는|계신|자란|태어난)\s*(?:곳|지역|나라|도시|동네)/,
      /(?:서양|동양|유럽|해외|외국)(?:에서는|에선)/,
      /(?:서양|동양|해외|외국)(?:과|와)\s*(?:비교|비해)|(?:서양|동양|해외|외국)에\s*비해|(?:서양|동양)보다/,
      /(?:서양|동양)(?:과|와)\s*(?:동양|서양|한국|일본|중국)/,
      /(?:서양|동양)(?:\s*사람들|인들)/,
    ],
  };
  var VISITOR_LANGS = ['ja', 'en', 'zh', 'ko'];

  function anyMatch(list, text) {
    for (var i = 0; i < list.length; i++) if (list[i].test(text)) return true;
    return false;
  }

  /* lang を省いたときの推定（後方互換）。1言語だけを返す。 */
  function guessLang(text) {
    var s = String(text || '');
    if (/[가-힣]/.test(s)) return 'ko';
    if (/[ぁ-んァ-ヶ]/.test(s)) return 'ja';
    if (/[一-龥]/.test(s)) return 'zh';
    return 'en';
  }

  function isVisitorDirected(text, lang) {
    var s = String(text || '').replace(/[’‘]/g, "'");
    if (!s.trim()) return false;
    var l = VISITOR_LANGS.indexOf(lang) !== -1 ? lang : guessLang(s);
    return anyMatch(VISITOR_PATTERNS[l], s);
  }

  function koTopic(name) {
    var code = name.charCodeAt(name.length - 1);
    if (code < 0xac00 || code > 0xd7a3) return '';
    return (code - 0xac00) % 28 ? '은' : '는';
  }

  /* 対象名から作る安全な代替の質問3件（何か／どう作られ・使われるか／なぜこの形か）。来訪者には問い返さない。 */
  function safeObjectChips(objectName) {
    var name = String(objectName || '').replace(/\s+/g, ' ').trim();
    if (!name) {
      return [
        { q: 'What is this?', q_ja: 'これは何ですか？', q_zh: '这个是什么？', q_ko: '이것은 무엇인가요?' },
        { q: 'How is this made and used?', q_ja: 'これは、どのように作られ、使われますか？', q_zh: '这个是怎么做的，又是怎么用的？', q_ko: '이것은 어떻게 만들고, 어떻게 쓰나요?' },
        { q: 'Why does this look the way it does?', q_ja: 'これは、なぜこの形（見た目）なのですか？', q_zh: '这个为什么是这个样子？', q_ko: '이것은 왜 이런 모양인가요?' },
      ];
    }
    var topic = koTopic(name);
    var ko = topic ? '‘' + name + '’' + topic + ' ' : '‘' + name + '’, 이것은 ';
    return [
      { q: 'What is “' + name + '”?', q_ja: '「' + name + '」は何ですか？', q_zh: '“' + name + '”是什么？', q_ko: ko + '무엇인가요?' },
      { q: 'How is “' + name + '” made and used?', q_ja: '「' + name + '」は、どのように作られ、使われますか？', q_zh: '“' + name + '”是怎么做的，又是怎么用的？', q_ko: ko + '어떻게 만들고, 어떻게 쓰나요?' },
      { q: 'Why does “' + name + '” look the way it does?', q_ja: '「' + name + '」は、なぜこの形（見た目）なのですか？', q_zh: '“' + name + '”为什么是这个样子？', q_ko: ko + '왜 이런 모양인가요?' },
    ];
  }

  function chipKey(lang) {
    if (lang === 'ja') return 'q_ja';
    if (lang === 'zh') return 'q_zh';
    if (lang === 'ko') return 'q_ko';
    return 'q';
  }

  /* 来訪者向け・地域まとめの問いなら、対象についての安全な問い（何ですか）に置き換える。 */
  /* text は lang の文として判定し、差し替えも lang の文で返す。lang を省いたときは文字の種類から推定する。 */
  function guardQuestion(text, objectName, lang) {
    var l = VISITOR_LANGS.indexOf(lang) !== -1 ? lang : guessLang(text);
    if (!isVisitorDirected(text, l)) return text;
    return safeObjectChips(objectName)[0][chipKey(l)];
  }

  /* 画面に出る文（ask-sheet の chipTextFor と同じフォールバック）を、その文の言語だけで判定する。
     自分の言語の欄が英語の写し（q と同じ）なら英語として判定する。 */
  function chipShownText(chip, lang) {
    var key = chipKey(lang);
    var own = chip[key];
    if (own && !(key !== 'q' && own === chip.q)) return { text: own, lang: lang };
    var text = own || chip.q || chip.q_ja || '';
    return { text: text, lang: guessLang(text) };
  }

  /* lang を渡したときは、その画面に出る文だけを判定する（zh の一致で ja/en 画面のチップを落とさない）。
     lang を省いたときは、4言語の欄をそれぞれの言語で判定し、どれかが一致すれば true（後方互換）。 */
  function chipIsVisitorDirected(chip, lang) {
    if (!chip) return false;
    var langs = VISITOR_LANGS.indexOf(lang) !== -1 ? [lang] : VISITOR_LANGS;
    for (var i = 0; i < langs.length; i++) {
      var shown = chipShownText(chip, langs[i]);
      if (isVisitorDirected(shown.text, shown.lang)) return true;
    }
    return false;
  }

  /* 結果の curiosity_hook を言語ごとに判定し、問い返し・地域まとめなら対象についての問いに差し替えた写しを返す。
     本文（#hook-text）・見比べシート・デモ比較・質問の【文脈】は、すべてこの写しを使う。 */
  var HOOK_FIELDS = { en: 'curiosity_hook', ja: 'curiosity_hook_ja', zh: 'curiosity_hook_zh', ko: 'curiosity_hook_ko' };
  function guardHooks(result, objectName) {
    if (!result || typeof result !== 'object') return result;
    var out = {};
    Object.keys(result).forEach(function (k) { out[k] = result[k]; });
    Object.keys(HOOK_FIELDS).forEach(function (l) {
      var field = HOOK_FIELDS[l];
      if (typeof out[field] === 'string' && out[field]) out[field] = guardQuestion(out[field], objectName, l);
    });
    return out;
  }

  function sameChip(a, b) {
    return sameQ(a.q, b.q) || sameQ(a.q_ja, b.q_ja) || sameQ(a.q_zh, b.q_zh) || sameQ(a.q_ko, b.q_ko);
  }

  function normalizeAskResult(raw, meta) {
    raw = raw || {};
    meta = meta || {};
    var all = [];
    var list = Array.isArray(raw.next_questions) ? raw.next_questions : [];
    list.forEach(function (item) {
      if (typeof item === 'string') pushChip(all, item, item, '', '', Infinity);
      else if (item) pushChip(all, item.q || item.en || '', item.q_ja || item.ja || '', item.q_zh || '', item.q_ko || '', Infinity);
    });
    if (!all.length && (raw.next_question || raw.next_question_ja)) {
      pushChip(all, raw.next_question || '', raw.next_question_ja || '', '', '', Infinity);
    }
    var chips = [];
    var dropped = 0;
    all.forEach(function (chip) {
      if (chipIsVisitorDirected(chip, meta.lang)) { dropped++; return; }
      if (chips.length < 3) chips.push(chip);
    });
    if (dropped) {
      var room = Math.min(dropped, 3 - chips.length);
      safeObjectChips(meta.objectName).forEach(function (safe) {
        if (room <= 0) return;
        for (var i = 0; i < chips.length; i++) if (sameChip(chips[i], safe)) return;
        chips.push(safe);
        room--;
      });
    }
    var grounding = raw.grounding === 'registered' || raw.grounding === 'both' || raw.grounding === 'ai' ? raw.grounding : '';
    if (!meta.hadRegistered) grounding = 'ai';
    else if (!grounding) grounding = 'both';
    return {
      answer: String(raw.answer || ''),
      answer_ja: String(raw.answer_ja || ''),
      answer_zh: String(raw.answer_zh || ''),
      answer_ko: String(raw.answer_ko || ''),
      chips: chips,
      grounding: grounding,
      scene_note: String(raw.scene_note || '').slice(0, 400),
      source: meta.source || raw.source || 'gemini',
    };
  }

  /* 見本の話題。最初の問いと、そこから辿る用意した質問ごとに別の例示回答を持つ。
     用意していない質問は、別の回答の使い回しをしない。 */
  function LQ(ja, en, zh, ko) { return { ja: ja, en: en, zh: zh, ko: ko }; }
  /* row[9]（任意）: 施設（パックの facility_id）ごとの回答。同じ質問が別のパックの hook から辿れ、
     パックの本文が違うときに使う。無い施設は row[4..7] の回答。 */
  function packSubject(hooks, rows) {
    var replies = rows.map(function (row) {
      return {
        q: LQ(row[0], row[1], row[2], row[3]),
        a: LQ(row[4], row[5], row[6], row[7]),
        next: row[8] || [],
        byFacility: row[9] || null,
      };
    });
    return { hooks: hooks, replies: replies };
  }
  var DEMO_MISS = LQ(
    'デモでは、用意した質問にだけ答えられます。',
    'In the demo, only the prepared questions can be answered.',
    '演示里只能回答准备好的问题。',
    '데모에서는 준비한 질문에만 답할 수 있습니다.'
  );
  var SAMPLE_SUBJECTS = {
    /* 最初の問いと続く問いは、写真と字幕に写っているもの（木彫りの熊・観葉植物・障子）に合わせる。
       年代・産地など写真から分からない話は書かない。観葉植物の種類や手入れの方法は決めつけない
       （test/ask-engine.test.js で確かめる）。
       0: フック（熊の姿）→ 4（熊の木）, 1（観葉植物）。4 → 18, 2（障子）。1 → 3, 6（観葉植物）。2 → 5, 1。
       入口の行（7〜17）の next は 4 か 1 だけ（test/demo-entry-points.test.js） */
    bear: packSubject(LQ(
      'この木彫りの熊は、どんな姿を彫ったものですか？',
      'What pose is this carved bear shown in?',
      '这只木雕熊雕的是什么姿态？',
      '이 나무 곰은 어떤 모습을 깎은 것인가요?'
    ), [
      ['この木彫りの熊は、どんな姿を彫ったものですか？', 'What pose is this carved bear shown in?', '这只木雕熊雕的是什么姿态？', '이 나무 곰은 어떤 모습을 깎은 것인가요?',
        '四本の足で立ち、口を開けた熊の姿が彫られています。顔は右を向いています。',
        'It shows a bear standing on all four legs with its mouth open. Its face is turned to the right.',
        '雕的是四脚站立、张着嘴的熊。脸朝向右边。',
        '네 발로 서서 입을 벌린 곰의 모습이 새겨져 있습니다. 얼굴은 오른쪽을 향하고 있습니다.', [4, 1]],
      ['左の観葉植物は、どう飾られていますか？', 'How is the houseplant on the left displayed?', '左边的观叶植物是怎么摆设的？', '왼쪽의 관엽식물은 어떻게 장식되어 있나요?',
        '鉢に植えられ、熊の左上の障子の前に吊り下げられています。どの種類の植物かは、この写真だけでは言えません。',
        'It is planted in a pot that hangs in front of the shoji, to the upper left of the bear. Which kind of plant it is cannot be told from this photo alone.',
        '它种在花盆里，吊在熊左上方的障子纸门前面。是哪一种植物，仅凭这张照片无法断定。',
        '화분에 심겨, 곰의 왼쪽 위 쇼지 문 앞에 매달려 있습니다. 어떤 종류의 식물인지는 이 사진만으로는 말할 수 없습니다.', [3, 6]],
      ['この熊の後ろに見えるのは、何ですか？', 'What is behind this bear?', '这只熊后面看到的是什么？', '이 곰 뒤로 보이는 것은 무엇인가요?',
        '熊の後ろに見えるのは障子です。木の格子に紙を貼った建具です。',
        'Behind the bear is a shoji screen. It is a fitting made of paper on a wooden lattice.',
        '熊后面看到的是障子纸门。是在木格上糊纸做成的门窗。',
        '곰 뒤로 보이는 것은 쇼지 문입니다. 나무 격자에 종이를 바른 문입니다.', [5, 1]],
      ['観葉植物は、なぜ部屋に置かれるのですか？', 'Why are houseplants kept in a room?', '为什么要在房间里放观叶植物？', '관엽식물은 왜 방에 두나요?',
        '葉の緑を眺めて楽しむため、と説明されることが多いです。この部屋に置いた理由は、この写真だけでは分かりません。',
        'It is often explained as a way to enjoy the green of the leaves. Why it was placed in this room cannot be told from this photo alone.',
        '多被解释为是为了欣赏叶子的绿色。这个房间为什么放它，仅凭这张照片看不出来。',
        '잎의 초록빛을 보며 즐기기 위해서라고 설명되는 경우가 많습니다. 이 방에 둔 이유는 이 사진만으로는 알 수 없습니다.', []],
      ['こうした木彫りの熊は、どんな木で彫られるとされますか？', 'What wood are carved bears like this said to be made from?', '这样的木雕熊，据说是用什么木头雕的？', '이런 나무 곰은 어떤 나무로 깎는다고 하나요?',
        '柔らかい木を刻んだ、とされることが多いです。この熊の樹種は、この写真だけでは言えません。',
        'It is often said to be a soft wood. The wood of this bear cannot be told from this photo alone.',
        '多说是用较软的木头刻的。这只熊用的是什么木头，仅凭这张照片无法断定。',
        '무른 나무로 새겼다고 하는 경우가 많습니다. 이 곰의 나무 종류는 이 사진만으로는 말할 수 없습니다.', [18, 2]],
      ['障子とは、何ですか？', 'What is a shoji?', '障子是什么？', '쇼지란 무엇인가요?',
        '木の格子に紙を貼った建具です。部屋の仕切りや窓に使われます。',
        'It is a fitting made of paper on a wooden lattice. It is used to divide rooms and to cover windows.',
        '这是在木格上糊纸做成的门窗。用来隔开房间，或者装在窗户上。',
        '나무 격자에 종이를 바른 문입니다. 방을 나누거나 창에 씁니다.', []],
      ['観葉植物の手入れは、どうするのですか？', 'How is a houseplant looked after?', '观叶植物要怎么照料？', '관엽식물은 어떻게 돌보나요?',
        '水やりや置き場所は、植物の種類によって違うとされます。この植物の種類はこの写真だけでは言えないので、手入れの方法はここでは決めません。',
        'Watering and where to place it are said to differ by the kind of plant. The kind of this plant cannot be told from this photo, so this example does not set a way to care for it.',
        '一般认为，浇水和摆放位置因植物种类而不同。这株植物的种类仅凭这张照片无法断定，所以这里不规定照料方法。',
        '물 주기나 두는 곳은 식물의 종류에 따라 다르다고 합니다. 이 식물의 종류는 이 사진만으로는 말할 수 없으므로, 돌보는 방법은 여기서 정하지 않습니다.', []],
      /* 7〜17: 入口用の返答（7, 8: シーン入口。9〜11: タグ0 木彫りの熊。12〜14: タグ1 観葉植物。15〜17: タグ2 障子）。
         写真（assets/demo/bear.jpg）に合わせ、確かなことだけを書く（年代・産地・由来は書かない） */
      ['この木彫りの熊は、何でできていますか？', 'What is this carved bear made of?', '这只木雕熊是用什么做的？', '이 나무 곰은 무엇으로 만들었나요?',
        'この熊は、木を彫って作った置き物です。北海道の民芸品として知られる品です。',
        'This bear is an ornament carved from wood. It is known as a Hokkaido folk craft.',
        '这只熊是用木头雕成的摆件。它作为北海道的民间工艺品而为人所知。',
        '이 곰은 나무를 깎아 만든 장식품입니다. 홋카이도의 민예품으로 알려진 물건입니다.', [4, 1]],
      ['この木彫りの熊は、どう使われるものですか？', 'How is this carved bear used?', '这只木雕熊是怎么用的？', '이 나무 곰은 어떻게 쓰이는 물건인가요?',
        'この熊は、家に飾って眺める置き物として使われます。道具として使う品ではありません。',
        'This bear is used as an ornament to set out and look at. It is not a tool.',
        '这只熊是摆在家里观赏的摆件。它不是拿来用的工具。',
        '이 곰은 집에 두고 보는 장식품으로 쓰입니다. 도구로 쓰는 물건이 아닙니다.', [4, 1]],
      ['「木彫りの熊」は、どういうものですか？', 'What is a “carved wooden bear”?', '“木雕熊”是什么样的东西？', '‘나무 곰 조각’은 어떤 것인가요?',
        '木を彫って作った、熊の置き物です。北海道の民芸品として知られています。',
        'It is a bear ornament carved from wood. It is known as a Hokkaido folk craft.',
        '这是用木头雕成的熊摆件。作为北海道的民间工艺品而为人所知。',
        '나무를 깎아 만든 곰 장식품입니다. 홋카이도의 민예품으로 알려져 있습니다.', [4, 1]],
      ['「木彫りの熊」は、どうやって作られるのですか？', 'How is a “carved wooden bear” made?', '“木雕熊”是怎么做出来的？', '‘나무 곰 조각’은 어떻게 만드나요?',
        '木を刻んで、熊の形を彫り出して作ります。刻み方の細かな手順は、この例示では決めません。',
        'It is made by cutting the shape of a bear out of wood. This example does not fix the exact steps of the carving.',
        '从木头上刻出熊的形状做成。具体的刻法，这个示例不作规定。',
        '나무를 새겨 곰의 모양을 깎아 내어 만듭니다. 깎는 세부 순서는 이 예시에서 정하지 않습니다.', [4]],
      ['「木彫りの熊」の毛並みは、どう表されていますか？', 'How is the fur of the “carved wooden bear” shown?', '“木雕熊”的毛是怎么表现的？', '‘나무 곰 조각’의 털은 어떻게 표현되어 있나요?',
        '体の毛並みは、木に入れた細かい刻み目で表されています。どの道具で刻んだかは、この写真だけでは言えません。',
        'The fur is carved as small notches in the wood. Which tools were used cannot be told from this photo alone.',
        '身上的毛是用刻在木头上的细小刻痕表现的。用什么工具刻的，仅凭这张照片无法断定。',
        '몸의 털은 나무에 낸 잔 칼자국으로 표현되어 있습니다. 어떤 도구로 깎았는지는 이 사진만으로는 말할 수 없습니다.', [4]],
      ['「観葉植物」は、どういうものですか？', 'What is a “houseplant”?', '“观叶植物”是什么样的东西？', '‘관엽식물’은 어떤 것인가요?',
        '葉を眺めて楽しむために、室内に置く植物です。この植物がどの種類かは、この写真だけでは言えません。',
        'It is a plant kept indoors to enjoy its leaves. Which kind this plant is cannot be told from this photo alone.',
        '是为了欣赏叶子而放在室内的植物。这株植物是哪一种，仅凭这张照片无法断定。',
        '잎을 보며 즐기기 위해 실내에 두는 식물입니다. 이 식물이 어떤 종류인지는 이 사진만으로는 말할 수 없습니다.', [1]],
      ['「観葉植物」の葉は、どんな形ですか？', 'What shape are the leaves of the “houseplant”?', '“观叶植物”的叶子是什么形状？', '‘관엽식물’의 잎은 어떤 모양인가요?',
        'ハート形に近い葉が、たくさんついています。葉の形だけで種類を決めることは、ここではしません。',
        'It has many leaves of a roughly heart-like shape. This example does not decide the kind of plant from the leaf shape alone.',
        '上面有很多接近心形的叶子。这里不只凭叶子的形状来断定品种。',
        '하트 모양에 가까운 잎이 많이 달려 있습니다. 잎 모양만으로 종류를 정하는 것은 여기서는 하지 않습니다.', [1]],
      ['「観葉植物」の種類は、何ですか？', 'What kind of plant is the “houseplant”?', '“观叶植物”是什么品种？', '‘관엽식물’의 종류는 무엇인가요?',
        '種類は、この写真だけでは言えません。似た形の葉を持つ植物はいくつもある、とされます。',
        'The kind cannot be told from this photo alone. Many plants are said to have leaves of a similar shape.',
        '品种仅凭这张照片无法断定。一般认为，叶子形状相似的植物有好几种。',
        '종류는 이 사진만으로는 말할 수 없습니다. 비슷한 모양의 잎을 가진 식물은 여러 가지가 있다고 합니다.', [1]],
      ['後ろの「障子」は、どういうものですか？', 'What is the “shoji screen” behind the bear?', '后面的“障子纸门”是什么样的东西？', '뒤쪽의 ‘쇼지 문’은 어떤 것인가요?',
        '障子は、木の格子に紙を貼った建具です。部屋と外の間や、部屋どうしの仕切りに使われます。',
        'A shoji is a fitting made of paper on a wooden lattice. It is used between a room and the outside, or between rooms.',
        '障子纸门是在木格上糊纸做成的门窗。用在房间和外面之间，或者房间与房间之间。',
        '쇼지 문은 나무 격자에 종이를 바른 문입니다. 방과 바깥 사이나, 방과 방 사이를 나누는 데 씁니다.', [1]],
      ['「障子」の紙は、どんな働きをするのですか？', 'What does the paper of a “shoji screen” do?', '“障子纸门”上的纸有什么作用？', '‘쇼지 문’의 종이는 어떤 역할을 하나요?',
        '紙を通した光が、柔らかく部屋に入る、とされます。外からの視線をさえぎる役目もある、と説明されます。',
        'Light through the paper is said to come into the room softly. The paper is also explained as keeping the room out of view from outside.',
        '一般认为，透过纸的光会柔和地照进房间。纸也被解释为能挡住外面的视线。',
        '종이를 통과한 빛이 부드럽게 방에 들어온다고 합니다. 바깥의 시선을 가리는 역할도 한다고 설명됩니다.', [1]],
      ['「障子」は、どう開け閉めするのですか？', 'How is a “shoji screen” opened and closed?', '“障子纸门”是怎么开关的？', '‘쇼지 문’은 어떻게 여닫나요?',
        '多くの障子は、横に滑らせて開け閉めする引き戸です。敷居の溝に沿って動かします。',
        'Most shoji are sliding panels, opened and closed by moving them sideways. They run along a groove in the sill.',
        '大多数障子纸门是横向推拉开关的拉门。沿着门槛上的槽移动。',
        '대부분의 쇼지 문은 옆으로 밀어서 여닫는 미닫이입니다. 문지방의 홈을 따라 움직입니다.', [1]],
      // 18: 熊（4・8 の続き）。入口の添字（7〜17）を崩さないよう末尾に置く
      ['小さい木彫りの熊は、家でどう飾られるのですか？', 'How is a small carved bear displayed at home?', '小的木雕熊在家里怎么摆设？', '작은 나무 곰은 집에서 어떻게 장식하나요?',
        '棚などに置いて眺める置き物として飾られます。置き方に決まりがあるかどうかは、この例示では決めません。',
        'It is displayed as an ornament to look at, for example on a shelf. This example does not say whether there is a fixed way to set it.',
        '它作为观赏的摆件，摆在架子等地方。有没有固定的摆法，这个示例不作规定。',
        '선반 같은 곳에 두고 보는 장식품으로 장식합니다. 두는 방식에 정해진 규칙이 있는지는 이 예시에서 정하지 않습니다.', []],
    ]),
    tea: packSubject(LQ(
      'この抹茶は、どうやって点てるのですか？',
      'How is this matcha whisked?',
      '这碗抹茶是怎么点的？',
      '이 말차는 어떻게 치나요?'
    ), [
      ['この抹茶は、どうやって点てるのですか？', 'How is this matcha whisked?', '这碗抹茶是怎么点的？', '이 말차는 어떻게 치나요?',
        '抹茶は、湯に浸して出すのではなく、茶碗の中で茶筅を使って点てる、とされます。点てる手前は、客の前で静かに進むものとされます。',
        'Matcha is said to be whisked with a bamboo whisk in the bowl, not steeped in water. The preparation is said to proceed quietly in front of the guest.',
        '一般认为抹茶不是泡出来的，而是在茶碗里用茶筅点出来的。点茶的步骤，一般认为是在客人面前安静进行的。',
        '말차는 물에 우려내는 것이 아니라, 찻잔 안에서 차선으로 친다고 합니다. 치는 절차는 손님 앞에서 조용히 진행된다고 합니다.', [1, 2]],
      ['茶碗は、なぜ飲む前に回すのですか？', 'Why turn the tea bowl before you drink?', '为什么喝茶前要转动茶碗？', '찻잔은 왜 마시기 전에 돌리나요?',
        '茶碗を回すのは、正面を避けて口をつけるため、と説明されることが多いです。',
        'Turning the bowl is often explained as a way to drink away from the front.',
        '转动茶碗，多被解释为避开正面再喝。',
        '찻잔을 돌리는 것은 정면을 피해서 마시기 위해서라고 설명되는 경우가 많습니다.', [3, 4]],
      ['茶筅は、何をするためのものですか？', 'What is the bamboo whisk for?', '茶筅是用来做什么的？', '차선은 무엇을 하는 도구인가요?',
        '茶筅は、抹茶と湯を混ぜて泡を立てる道具だとされます。',
        'The whisk is said to be the tool that mixes the tea and hot water into foam.',
        '茶筅一般被看作把抹茶和热水搅出泡沫的工具。',
        '차선은 말차와 뜨거운 물을 섞어 거품을 내는 도구라고 합니다.', [5, 6]],
      ['もてなす側の手間は、なぜ見えない方がよいのですか？', 'Why is the host’s effort said to stay unseen?', '为什么说主人的功夫最好不被看见？', '대접하는 쪽의 수고는 왜 보이지 않는 편이 좋다고 하나요?',
        '手間を目立たせないことが、もてなしの形の一つだとされます。この例示は、目の前の仕込みの話です。',
        'Keeping the work unobtrusive is said to be one form of hospitality. This example is about the preparation in front of you.',
        '不让功夫显眼，被看作待客的一种形式。这个示例说的是眼前的准备。',
        '수고를 드러내지 않는 것이 대접의 한 형태라고 합니다. 이 예시는 눈앞의 준비에 대한 이야기입니다.', []],
      ['このお茶は、苦いのが普通ですか？', 'Is this tea usually bitter?', '这种茶通常是苦的吗？', '이 차는 보통 쓴가요?',
        '抹茶は苦みがあるものとされます。甘さは菓子の側に置く、と説明されることが多いです。',
        'Matcha is said to taste bitter. The sweetness is often explained as belonging to the sweet served with it.',
        '一般认为抹茶带苦味。甜味多被说成是搭配的点心那边的事。',
        '말차는 쓴맛이 있다고 합니다. 단맛은 함께 내는 과자 쪽에 둔다고 설명되는 경우가 많습니다.', []],
      ['点てたあとの泡は、何を見ればよいのですか？', 'What do you look at in the foam after whisking?', '点好之后，泡沫要看什么？', '친 다음의 거품은 무엇을 보나요?',
        '泡の細かさを見る、とされる見方があります。味の前に、表面の様子を見る例です。',
        'One way of looking is said to be the fineness of the foam. This example is about noticing the surface before the taste.',
        '有一种看法是看泡沫细不细。这个示例是在尝味之前先看表面。',
        '거품이 고운지를 본다고 하는 보는 법이 있습니다. 맛보다 먼저 표면을 보는 예입니다.', []],
      ['湯の温度は、どのくらいだとされますか？', 'How hot is the water said to be?', '据说水温大概是多少？', '물 온도는 어느 정도라고 하나요?',
        '沸騰した湯をそのまま使わない、とされることが多いです。一度冷ました湯で点てる、と説明されます。',
        'It is often said that you do not use water at a full boil. The tea is explained as whisked with water that has cooled a little.',
        '多说不要直接用刚沸的水。一般解释为用稍放凉的水来点。',
        '팔팔 끓인 물을 그대로 쓰지 않는다고 하는 경우가 많습니다. 한 번 식힌 물로 친다고 설명됩니다.', []],
      ['この抹茶は、どういう飲みものですか？', 'What kind of drink is this matcha?', '这碗抹茶是什么样的饮品？', '이 말차는 어떤 음료인가요?',
        '抹茶は、湯に浸して出すのではなく、茶碗の中で茶筅で点てて飲むお茶だとされます。苦みのあるお茶で、甘さは一緒に出す菓子の側に置く、と説明されることが多いです。',
        'Matcha is said to be a tea that is whisked with a bamboo whisk in the bowl and then drunk, not steeped in water. It is said to taste bitter, and the sweetness is often explained as belonging to the sweet served with it.',
        '一般认为抹茶不是泡出来的，而是在茶碗里用茶筅点好再喝的茶。它带苦味，甜味多被说成是搭配的点心那边的事。',
        '말차는 물에 우려내는 것이 아니라, 찻잔 안에서 차선으로 쳐서 마시는 차라고 합니다. 쓴맛이 있는 차로, 단맛은 함께 내는 과자 쪽에 둔다고 설명되는 경우가 많습니다.', [1, 2]],
      ['この抹茶は、どうやって飲むのですか？', 'How is this matcha drunk?', '这碗抹茶怎么喝？', '이 말차는 어떻게 마시나요?',
        '茶碗を手のひらに載せ、飲む前に回してから飲む、とされます。回すのは、正面を避けて口をつけるため、と説明されることが多いです。',
        'The bowl is said to be held in the palm and turned before drinking. The turn is often explained as a way to drink away from the front.',
        '一般认为是把茶碗托在手心上，先转一转再喝。转动多被解释为是为了避开正面再喝。',
        '찻잔을 손바닥에 올리고, 마시기 전에 돌린 다음 마신다고 합니다. 돌리는 것은 정면을 피해서 입을 대기 위해서라고 설명되는 경우가 많습니다.', [1]],
      ['「茶碗」は、どういうものですか？', 'What is the “tea bowl”?', '“茶碗”是什么样的东西？', '‘찻잔’은 어떤 것인가요?',
        '手のひらに載せて持つ、陶器の茶碗です。抹茶はこの中で点てられ、飲む前に回してから口をつける、とされます。',
        'It is a ceramic bowl held in the palm. The matcha is said to be whisked in it, and the bowl is turned before drinking.',
        '这是托在手心上拿的陶制茶碗。一般认为抹茶就在碗里点，喝之前要先转一转。',
        '손바닥에 올려 드는 도자기 찻잔입니다. 말차는 그 안에서 치고, 마시기 전에 돌린 다음 입을 댄다고 합니다.', [1, 2]],
      ['「茶碗」は、どうやって使われるのですか？', 'How is the “tea bowl” used?', '“茶碗”是怎么用的？', '‘찻잔’은 어떻게 쓰이나요?',
        '茶碗の中で茶筅を使って抹茶を点て、客はその茶碗から飲む、とされます。飲む前に、手のひらの上で回す、と説明されます。',
        'The matcha is said to be whisked with the bamboo whisk in the bowl, and the guest drinks from that bowl. It is explained as turned on the palm before drinking.',
        '一般认为是在茶碗里用茶筅点好抹茶，客人就用这只茶碗喝。一般解释为喝之前要在手心上转一转。',
        '찻잔 안에서 차선으로 말차를 치고, 손님은 그 찻잔으로 마신다고 합니다. 마시기 전에 손바닥 위에서 돌린다고 설명됩니다.', [1, 2]],
      ['「茶碗」は、なぜこの形をしているのですか？', 'Why does the “tea bowl” look the way it does?', '“茶碗”为什么是这个形状？', '‘찻잔’은 왜 이런 모양인가요?',
        '手のひらに載せて持ち、飲む前に回すための茶碗だから、とされます。回すのは、絵のある正面を口から避けるため、と説明されます。',
        'It is said to be a bowl made to be held in the palm and turned before drinking. The turn is explained as keeping the front, the side with the design, away from the mouth.',
        '一般认为，因为这是托在手心上拿、喝之前要转一转的茶碗。转动被解释为是为了让带图案的正面避开嘴。',
        '손바닥에 올려 들고, 마시기 전에 돌리기 위한 찻잔이기 때문이라고 합니다. 돌리는 것은 그림이 있는 정면을 입에서 피하기 위해서라고 설명됩니다.', [2]],
      ['「茶筅」は、どういうものですか？', 'What is the “bamboo whisk”?', '“茶筅”是什么样的东西？', '‘차선’은 어떤 것인가요?',
        '先が細かく分かれた、竹の道具です。抹茶と湯を混ぜて泡を立てるのに使う、とされます。',
        'It is a bamboo tool whose end is split into fine tines. It is said to be used to mix matcha and hot water and raise a foam.',
        '这是前端分成许多细丝的竹制用具。一般认为是用来把抹茶和热水搅匀、打出泡沫的。',
        '끝이 가늘게 갈라진 대나무 도구입니다. 말차와 뜨거운 물을 섞어 거품을 내는 데 쓴다고 합니다.', [2]],
      ['「茶筅」は、どうやって使われるのですか？', 'How is the “bamboo whisk” used?', '“茶筅”是怎么用的？', '‘차선’은 어떻게 쓰이나요?',
        '茶碗に抹茶と湯を入れ、茶筅を動かして混ぜ、泡を立てる、とされます。点てたあとは、泡の細かさを見る、とされる見方があります。',
        'With matcha and hot water in the bowl, the whisk is said to be moved to mix them and raise a foam. After whisking, one way of looking is said to be the fineness of the foam.',
        '一般认为是在茶碗里放入抹茶和热水，动茶筅把它们搅匀、打出泡沫。点好之后，有一种看法是看泡沫细不细。',
        '찻잔에 말차와 뜨거운 물을 넣고, 차선을 움직여 섞어 거품을 낸다고 합니다. 친 다음에는 거품이 고운지를 본다고 하는 보는 법이 있습니다.', [1]],
      ['「茶筅」は、なぜ先が細かく分かれているのですか？', 'Why is the “bamboo whisk” split into so many fine tines?', '“茶筅”的前端为什么分成许多细丝？', '‘차선’은 왜 끝이 가늘게 갈라져 있나요?',
        '先の細い竹で、お茶を泡立つまで点てるための形だとされます。それ以上の細かな理由は、この例示では決めません。',
        'It is said to be shaped with fine bamboo tines for whisking the tea until it froths. This example does not settle any finer reason.',
        '一般认为它是用细细的竹穗把茶点到起泡的形状。更细的理由，这个示例不作判断。',
        '가는 대나무 끝으로 차를 거품이 일 때까지 치기 위한 모양이라고 합니다. 그 이상의 자세한 이유는 이 예시에서 정하지 않습니다.', [1]],
    ]),
    sushi: packSubject(LQ(
      'この寿司は、どういう食べものですか？',
      'What kind of food is this sushi?',
      '这份寿司是什么样的食物？',
      '이 초밥은 어떤 음식인가요?'
    ), [
      ['この寿司は、どういう食べものですか？', 'What kind of food is this sushi?', '这份寿司是什么样的食物？', '이 초밥은 어떤 음식인가요?',
        '寿司は、酢で味をつけたご飯に、魚の一切れをのせた食べものだとされます。魚は冷たく、ご飯は人肌が目安だとされます。',
        'Sushi is said to be vinegared rice with a slice of fish on top. The fish is said to be cool, with the rice near body temperature.',
        '寿司一般被看作在用醋调味的米饭上放一片鱼的食物。一般认为鱼是凉的，米饭接近体温。',
        '초밥은 식초로 간을 한 밥 위에 생선 한 점을 올린 음식이라고 합니다. 생선은 차갑고, 밥은 체온 정도가 기준이라고 합니다.', [1, 2]],
      ['寿司では、なぜご飯が主なのですか？', 'Why is the rice said to be the main part of sushi?', '为什么说寿司里米饭才是主体？', '초밥에서는 왜 밥이 주된 것이라고 하나요?',
        '寿司の名は酢を合わせた飯に由来する、と説明されます。魚は上にのせるもの、とされます。',
        'The name is explained as coming from the vinegared rice. The fish is said to be what sits on top.',
        '寿司这个名字被解释为来自拌了醋的饭。鱼被看作放在上面的部分。',
        '초밥이라는 이름은 식초를 맞춘 밥에서 왔다고 설명됩니다. 생선은 위에 올리는 것이라고 합니다.', [3, 4]],
      ['醤油は、寿司のどこにつけるのですか？', 'Where should the soy sauce go on sushi?', '酱油应该蘸在寿司的哪里？', '간장은 초밥의 어디에 찍나요?',
        '醤油は魚の側につける、とされることが多いです。ご飯を汁に浸す食べ方は、この例示では勧めません。',
        'The soy sauce is often said to go on the fish side. This example does not suggest soaking the rice.',
        '多说酱油蘸在鱼的一侧。这个示例不建议把米饭浸进酱汁。',
        '간장은 생선 쪽에 찍는다고 하는 경우가 많습니다. 이 예시에서는 밥을 장에 담그라고는 하지 않습니다.', [5, 6]],
      ['ご飯と魚の間のわさびは、何のためですか？', 'What is the wasabi between the rice and the fish for?', '饭和鱼之间的山葵是做什么的？', '밥과 생선 사이의 와사비는 무엇 때문인가요?',
        'わさびは、魚の香りと合わせるためだとされます。量は店や人によって違う、とされます。',
        'Wasabi is said to meet the aroma of the fish. The amount is said to differ by shop and by person.',
        '一般认为山葵是为了和鱼的香气相配。分量据说因店和人而不同。',
        '와사비는 생선의 향과 맞추기 위한 것이라고 합니다. 양은 가게와 사람에 따라 다르다고 합니다.', []],
      ['寿司は、手で食べてよいのですか？', 'Is it all right to eat sushi by hand?', '寿司可以用手吃吗？', '초밥은 손으로 먹어도 되나요?',
        '手で食べることも、箸で食べることも、どちらもされるとされます。場のやり方に合わせる例です。',
        'Eating by hand and eating with chopsticks are both said to be done. This example is about following the place.',
        '一般认为用手吃或用筷子吃都可以。这个示例是说要看那个场合的做法。',
        '손으로 먹기도 하고 젓가락으로 먹기도 한다고 합니다. 그 자리의 방식에 맞추는 예입니다.', []],
      ['シャリの温度は、なぜ人肌だとされるのですか？', 'Why is the rice said to be near body temperature?', '为什么说醋饭要接近体温？', '밥의 온도는 왜 체온 정도라고 하나요?',
        '冷たい魚と、わずかに温かい飯の対比を味わうため、と説明されます。',
        'It is explained as a way to taste the contrast between cool fish and slightly warm rice.',
        '这被解释为品尝凉鱼和微温的饭之间的对比。',
        '차가운 생선과 살짝 따뜻한 밥의 대비를 맛보기 위해서라고 설명됩니다.', []],
      ['一口は、どのくらいの大きさだとされますか？', 'How big is one piece said to be?', '一般认为一口大概多大？', '한 점은 어느 정도 크기라고 하나요?',
        '一口で食べられる大きさに握る、とされることが多いです。この例示は、その目安の話です。',
        'It is often said to be shaped so it can be eaten in one bite. This example is about that rough size.',
        '多说捏成可以一口吃下的大小。这个示例说的是那个大致的标准。',
        '한 입에 먹을 수 있는 크기로 쥔다고 하는 경우가 많습니다. 이 예시는 그 기준에 대한 이야기입니다.', []],
      ['この寿司は、何でできていますか？', 'What is this sushi made of?', '这份寿司是用什么做的？', '이 초밥은 무엇으로 만들었나요?',
        'この寿司は、酢・砂糖・塩で味をつけたご飯と、その上にのせた魚の一切れでできています。主はご飯で、魚はその上のアクセントだとされます。',
        'This sushi is rice seasoned with vinegar, sugar and salt, with a slice of fish placed on top. The rice is said to be the main part, and the fish the accent on top of it.',
        '这份寿司由用醋、糖和盐调味的米饭，加上面的一片鱼组成。一般认为米饭是主体，鱼是上面的点缀。',
        '이 초밥은 식초·설탕·소금으로 간을 한 밥과, 그 위에 올린 생선 한 점으로 되어 있습니다. 주된 것은 밥이고, 생선은 그 위의 포인트라고 합니다.', [1, 2]],
      ['この寿司は、どうやって食べるのですか？', 'How is this sushi eaten?', '这份寿司怎么吃？', '이 초밥은 어떻게 먹나요?',
        '寿司は、手で食べることも、箸で食べることもされる、とされます。醤油はご飯の側を浸さず、魚につける、と説明されます。',
        'Sushi is said to be eaten either by hand or with chopsticks. The soy sauce is explained as going on the fish, not soaking the rice.',
        '一般认为寿司用手吃或用筷子吃都可以。酱油被解释为蘸在鱼上，而不是把饭浸进去。',
        '초밥은 손으로도 젓가락으로도 먹는다고 합니다. 간장은 밥 쪽을 담그지 않고 생선에 찍는다고 설명됩니다.', [1]],
      ['「酢飯」は、どういうものですか？', 'What is the “vinegared rice”?', '“醋饭”是什么样的东西？', '‘초밥용 밥’은 어떤 것인가요?',
        '寿司に使う、酢・砂糖・塩で味をつけたご飯です。その上に魚の一切れをのせて握りにする、とされます。',
        'It is the rice used for sushi, seasoned with vinegar, sugar and salt. A slice of fish is said to go on top of it to make each piece.',
        '这是做寿司用的、用醋、糖和盐调过味的米饭。一般认为在它上面放一片鱼，就成了握寿司。',
        '초밥에 쓰는, 식초·설탕·소금으로 간을 한 밥입니다. 그 위에 생선 한 점을 올려 초밥을 만든다고 합니다.', [1, 2]],
      ['「酢飯」は、どうやって作られるのですか？', 'How is the “vinegared rice” made?', '“醋饭”是怎么做的？', '‘초밥용 밥’은 어떻게 만드나요?',
        '炊いたご飯に、酢・砂糖・塩を合わせて味をつける、とされます。混ぜながらうちわであおぎ、ツヤを出す、と説明されます。',
        'Cooked rice is said to be seasoned with vinegar, sugar and salt. It is explained as fanned while it is mixed, to give it a shine.',
        '一般认为是在煮好的米饭里拌入醋、糖和盐来调味。一般解释为一边拌一边用扇子扇，让米饭有光泽。',
        '지은 밥에 식초·설탕·소금을 섞어 간을 한다고 합니다. 섞으면서 부채로 부쳐 윤기를 낸다고 설명됩니다.', [1, 2]],
      ['「酢飯」は、なぜツヤがあるのですか？', 'Why does the “vinegared rice” look glossy?', '“醋饭”为什么有光泽？', '‘초밥용 밥’은 왜 윤기가 나나요?',
        '味をつけたご飯を、うちわであおいでツヤを出す、とされます。ツヤが出る細かな仕組みまでは、この例示では扱いません。',
        'The seasoned rice is said to be fanned to give it a shine. This example does not go into the finer workings of the shine.',
        '一般认为是把调过味的米饭用扇子扇，让它有光泽。光泽是怎么出来的细节，这个示例不涉及。',
        '간을 한 밥을 부채로 부쳐 윤기를 낸다고 합니다. 윤기가 나는 자세한 원리는 이 예시에서 다루지 않습니다.', [1]],
      ['「ネタ」は、どういうものですか？', 'What is the “topping”?', '“寿司料”是什么样的东西？', '‘네타’는 어떤 것인가요?',
        '酢飯の上にのせる、魚などの一切れのことです。わさびは香りのためで、多すぎると魚の味が負ける、とされます。',
        'It is the slice of fish or other food placed on top of the rice. The wasabi is said to be there for aroma, and too much of it is said to overpower the fish.',
        '这是放在醋饭上面的一片鱼等食材。一般认为山葵是为了香气，放多了会盖过鱼的味道。',
        '초밥용 밥 위에 올리는 생선 등의 한 점입니다. 와사비는 향을 위한 것이고, 너무 많으면 생선 맛이 묻힌다고 합니다.', [1, 2]],
      ['「ネタ」は、どうやって酢飯にのせるのですか？', 'How is the “topping” put on the rice?', '“寿司料”是怎么放到醋饭上的？', '‘네타’는 어떻게 밥 위에 올리나요?',
        '切った魚の一切れを、酢飯の上にのせる、とされます。間にわさびを少し入れることが多い、と説明されます。',
        'The cut slice of fish is said to be placed on top of the rice. A little wasabi is often explained as going in between.',
        '一般认为是把切好的一片鱼放到醋饭上。中间多半会放一点山葵。',
        '자른 생선 한 점을 밥 위에 올린다고 합니다. 사이에 와사비를 조금 넣는 경우가 많다고 설명됩니다.', [2]],
      ['「ネタ」は、なぜ薄い一切れなのですか？', 'Why is the “topping” a thin slice?', '“寿司料”为什么是薄薄的一片？', '‘네타’는 왜 얇은 한 점인가요?',
        '魚は飯の上のアクセントで、主はご飯だから、とされます。わさびも香りのためで、多く載ると魚が負ける、と説明されます。',
        'The fish is said to be the accent on top of the rice, with the rice as the main part. The wasabi is explained as there for aroma, and a large dab is said to hide the fish.',
        '一般认为，鱼是饭上的点缀，主体是米饭。山葵被解释为是为了香气，放多了会盖过鱼。',
        '생선은 밥 위의 포인트이고, 주된 것은 밥이기 때문이라고 합니다. 와사비도 향을 위한 것이라, 많이 올리면 생선이 묻힌다고 설명됩니다.', [1]],
    ]),
    shrine: packSubject(LQ(
      'この鳥居は、何のためにあるのですか？',
      'What is this torii for?',
      '这座鸟居是做什么用的？',
      '이 도리이는 무엇을 위해 있나요?'
    ), [
      ['この鳥居は、何のためにあるのですか？', 'What is this torii for?', '这座鸟居是做什么用的？', '이 도리이는 무엇을 위해 있나요?',
        '鳥居は、神社の境内の入り口を示す門だとされます。鳥居の下では端を歩き、参道の真ん中は空ける、とされます。',
        'The torii is said to be the gate that marks the entrance to the shrine grounds. Under it, people are said to walk along the side and leave the middle of the path open.',
        '鸟居被看作标示神社境内入口的门。一般认为在鸟居下靠边走，把参道中间空出来。',
        '도리이는 신사 경내의 입구를 나타내는 문이라고 합니다. 도리이 아래에서는 가장자리로 걷고, 참배길의 한가운데는 비운다고 합니다.', [1, 2]],
      ['神社の参道は、なぜ真ん中を空けるのですか？', 'Why leave the middle of the shrine path open?', '为什么神社的参道要空出中间？', '신사의 참배길은 왜 한가운데를 비우나요?',
        '真ん中は神の通り道だとされるため、人は端を歩く、と説明されます。',
        'The middle is said to be the deity’s path, so people are explained as walking at the side.',
        '中间被看作神的通路，所以人们被说成要靠边走。',
        '한가운데는 신의 길이라고 하여, 사람은 가장자리로 걷는다고 설명됩니다.', [3, 4]],
      ['鳥居をくぐることは、何を意味しますか？', 'What is passing under the torii said to mean?', '穿过鸟居被认为意味着什么？', '도리이를 지나가는 것은 무엇을 뜻한다고 하나요?',
        '鳥居の内側は、社の側の区域に入る境だとされます。長い滞在を前提にした門ではありません。',
        'Passing the torii is said to be the line into the shrine’s side of the grounds. It is not described as a gate for a long stay.',
        '穿过鸟居被看作进入神社一侧范围的界线。它不是为了长时间停留的门。',
        '도리이를 지나는 것은 신사 쪽 구역으로 들어가는 경계라고 합니다. 오래 머물기 위한 문은 아닙니다.', [5, 6]],
      ['参拝は、どのくらい短い挨拶なのですか？', 'How short is a shrine visit said to be?', '参拜一般被说成多短的问候？', '참배는 얼마나 짧은 인사라고 하나요?',
        '二礼二拍手一礼のように、短い型で済ませる、とされることが多いです。',
        'It is often said to be a short form, such as two bows, two claps, and one bow.',
        '多说用很短的形式完成，比如两拜两拍一拜。',
        '두 번 절하고 두 번 박수치고 한 번 절하는 것처럼, 짧은 형식으로 마친다고 하는 경우가 많습니다.', []],
      ['賽銭は、どこで入れるのですか？', 'Where do you offer the coin?', '赛钱放在哪里？', '새전은 어디에 넣나요?',
        '賽銭は、拝殿の前の箱に入れる、とされます。金額に決まった正しさがある例ではありません。',
        'The coin is said to go in the box in front of the hall. This example does not set a correct amount.',
        '一般认为赛钱放进拜殿前的箱子。这个示例没有规定一个正确的金额。',
        '새전은 배전 앞의 상자에 넣는다고 합니다. 금액에 정해진 옳음이 있는 예는 아닙니다.', []],
      ['手を清める場所は、何と呼ばれますか？', 'What is the place for washing hands called?', '洗手的地方叫什么？', '손을 씻는 곳은 무엇이라고 부르나요?',
        '手水舎で手と口を清める、とされる流れです。やり方は場所によって案内が違います。',
        'The flow is said to be washing hands and mouth at the water basin. The instructions differ by place.',
        '一般的流程是在手水舍洗手和漱口。具体做法每个地方的说明不一样。',
        '데미즈야에서 손과 입을 씻는 흐름이라고 합니다. 방법은 장소에 따라 안내가 다릅니다.', []],
      ['写真を撮ってよい場所は、どこだとされますか？', 'Where is it said to be all right to take a photo?', '一般认为哪里可以拍照？', '사진은 어디서 찍어도 된다고 하나요?',
        '境内でも、建物の中や祭礼のそばは断られることがある、とされます。掲示を見る例です。',
        'Even in the grounds, it is said you may be asked not to photograph inside buildings or beside a rite. This example is about reading the notice.',
        '即便在境内，建筑物里面或仪式旁边也可能被拒绝拍照。这个示例是说要看告示。',
        '경내라도 건물 안이나 제례 옆은 거절될 수 있다고 합니다. 안내문을 보는 예입니다.', []],
      ['この鳥居と参道は、何ですか？', 'What are this torii and this path?', '这座鸟居和这条参道是什么？', '이 도리이와 참배길은 무엇인가요?',
        '鳥居は、神社の境内の入り口に立つ門です。参道は、そこから社殿へ向かう道です。',
        'The torii is the gate at the entrance to the shrine grounds. The approach is the path that leads from it to the hall.',
        '鸟居是立在神社境内入口的门。参道是从那里通往社殿的路。',
        '도리이는 신사 경내의 입구에 선 문입니다. 참배길은 거기서 본전으로 향하는 길입니다.', [1, 2]],
      ['この鳥居をくぐったら、まず何をするのですか？', 'What is done first after passing under this torii?', '穿过这座鸟居之后，先做什么？', '이 도리이를 지나면 먼저 무엇을 하나요?',
        '鳥居をくぐったら、参道の真ん中を避けて端を歩く、とされます。手水舎で手と口を清めてから、社殿へ向かう流れだと説明されます。',
        'After passing under the torii, people are said to walk along the side of the path, away from the middle. The flow is explained as washing the hands and mouth at the water basin before heading to the hall.',
        '一般认为穿过鸟居后，要避开参道中间、靠边走。之后一般解释为先在手水舍洗手和漱口，再走向社殿。',
        '도리이를 지나면 참배길의 한가운데를 피해 가장자리로 걷는다고 합니다. 데미즈야에서 손과 입을 씻고 나서 본전으로 향하는 흐름이라고 설명됩니다.', [1]],
      ['「鳥居」は、どういうものですか？', 'What is the “torii gate”?', '“鸟居”是什么样的东西？', '‘도리이’는 어떤 것인가요?',
        '鳥居は、境内の入り口を示す門です。くぐるところが、日常の道から境内へ入る境目だとされます。',
        'The torii is the gate that marks the start of the shrine grounds. Passing under it is said to be the point of stepping from the ordinary street into the grounds.',
        '鸟居是标示境内入口的门。一般认为，穿过它的地方就是从日常的道路进入境内的分界。',
        '도리이는 경내의 입구를 나타내는 문입니다. 그 아래를 지나는 곳이 일상의 길에서 경내로 들어가는 경계라고 합니다.', [1]],
      ['「鳥居」は、どうやって作られるのですか？', 'How is the “torii gate” built?', '“鸟居”是怎么建起来的？', '‘도리이’는 어떻게 만드나요?',
        '境内の入り口を示す門として立てられる、とされます。くぐるところが、日常の道から境内へ入る境目だと説明されます。',
        'It is said to be set up as the gate that marks the entrance to the shrine grounds. Passing under it is explained as the point of stepping from the ordinary street into the grounds.',
        '一般认为它是作为标示境内入口的门立起来的。穿过它的地方被解释为从日常的道路进入境内的分界。',
        '경내의 입구를 나타내는 문으로 세운다고 합니다. 그 아래를 지나는 곳이 일상의 길에서 경내로 들어가는 경계라고 설명됩니다.', [2]],
      ['「鳥居」は、なぜこの形をしているのですか？', 'Why does the “torii gate” look the way it does?', '“鸟居”为什么是这个形状？', '‘도리이’는 왜 이런 모양인가요?',
        '鳥居は、境内の入り口を示す門だから、門の形をしている、とされます。くぐるところが、日常の道から境内へ入る境目の目印になる、と説明されます。',
        'The torii is said to take the form of a gate because it marks the entrance to the shrine grounds. The place where it is passed under is explained as the marker between the ordinary street and the grounds.',
        '一般认为，鸟居是标示境内入口的门，所以是门的形状。穿过它的地方被解释为从日常道路进入境内的分界标志。',
        '도리이는 경내의 입구를 나타내는 문이라서 문의 모양을 한다고 합니다. 그 아래를 지나는 곳이 일상의 길에서 경내로 들어가는 경계의 표시가 된다고 설명됩니다.', [2]],
      ['「参道」は、どういうものですか？', 'What is the “approach” at a shrine?', '“参道”是什么样的路？', '‘참배길’은 어떤 것인가요?',
        '参道は、鳥居から社殿へ向かう道です。その先の社殿では、礼をして銭を入れ、また礼をする短い挨拶をする、とされます。',
        'The approach is the path from the gate toward the hall. At the hall it leads to, a visit is said to be a short greeting: bow, offer a coin, and bow again.',
        '参道是从鸟居通往社殿的路。一般认为在尽头的社殿前，要行礼、投钱、再行礼，做一个简短的问候。',
        '참배길은 도리이에서 본전으로 향하는 길입니다. 그 끝의 본전에서는 절하고 돈을 넣고 다시 절하는 짧은 인사를 한다고 합니다.', [1, 2]],
      ['「参道」は、どうやって歩くのですか？', 'How is the “approach” walked?', '“参道”要怎么走？', '‘참배길’은 어떻게 걷나요?',
        '参道は、真ん中を避けて端を歩く、とされます。真ん中は神様の通り道として空けておく、と説明されます。',
        'The approach is said to be walked along the side, away from the middle. The middle is explained as left clear as the path of the kami.',
        '一般认为走参道要避开中间、靠边走。中间被解释为留作神明通行的路。',
        '참배길은 한가운데를 피해 가장자리로 걷는다고 합니다. 한가운데는 신이 지나는 길로 비워 둔다고 설명됩니다.', [2]],
      ['「参道」は、何のためにある道ですか？', 'What is the “approach” there for?', '“参道”是为了什么而有的路？', '‘참배길’은 무엇을 위해 있는 길인가요?',
        '鳥居をくぐって社殿へ向かう順路を示す道、とされます。鳥居をくぐるところが、日常の道から境内へ入る境目だと説明されます。',
        'It is said to be the path that shows the way from the torii to the hall. Passing under the torii is explained as the point where the ordinary street gives way to the shrine grounds.',
        '一般认为它是指示从鸟居走向社殿的路线的路。穿过鸟居的地方，被解释为从日常的道路进入境内的分界。',
        '도리이를 지나 본전으로 향하는 순서를 나타내는 길이라고 합니다. 도리이를 지나는 곳이 일상의 길에서 경내로 들어가는 경계라고 설명됩니다.', [1, 2]],
    ]),
    wagashi: packSubject(LQ(
      'この和菓子は、どういうお菓子ですか？',
      'What kind of sweet is this wagashi?',
      '这块和菓子是什么样的点心？',
      '이 화과자는 어떤 과자인가요?'
    ), [
      ['この和菓子は、どういうお菓子ですか？', 'What kind of sweet is this wagashi?', '这块和菓子是什么样的点心？', '이 화과자는 어떤 과자인가요?',
        '和菓子は、季節を形に写した小さな菓子だとされます。味の前に、今の月が目に入るように作る、とされます。',
        'Wagashi is said to be a small sweet shaped to picture the season. It is said to be made so that the month is seen before it is tasted.',
        '和菓子一般被看作把季节做成形状的小点心。据说做法是让人在尝味之前先看见这个月。',
        '화과자는 계절을 모양으로 담은 작은 과자라고 합니다. 맛보다 먼저 지금의 달이 눈에 들어오게 만든다고 합니다.', [1, 2]],
      ['和菓子の形は、なぜ月ごとに変わるのですか？', 'Why does the sweet’s shape change each month?', '为什么和菓子的形状每个月都变？', '화과자의 모양은 왜 달마다 바뀌나요?',
        'その月の花や景色を形にする、とされるためです。一年中同じ形、という例ではありません。',
        'It is said to take the shape of that month’s flower or view. This example is not one shape for the whole year.',
        '这被说成是把那个月的花或景色做成形状。它不是全年同一个样子的例子。',
        '그 달의 꽃이나 풍경을 모양으로 하기 때문이라고 합니다. 일 년 내내 같은 모양인 예는 아닙니다.', [3, 4]],
      ['皿は、菓子のために何をしているのですか？', 'What is the plate doing for the sweet?', '盘子为点心做了什么？', '접시는 과자를 위해 무엇을 하나요?',
        '皿は、菓子の色と季節を引き立てる台だとされます。菓子だけを孤立させない、と説明されます。',
        'The plate is said to be the stand that sets off the sweet’s color and season. It is explained as not leaving the sweet alone.',
        '盘子被看作衬托点心颜色和季节的台子。一般解释为不让点心单独放着。',
        '접시는 과자의 색과 계절을 받치는 대라고 합니다. 과자만 따로 두지 않는다고 설명됩니다.', [5, 6]],
      ['和菓子は、なぜ甘くしないお茶と食べるのですか？', 'Why is wagashi eaten with tea that is not sweet?', '为什么和菓子要和不甜的茶一起吃？', '화과자는 왜 달지 않은 차와 먹나요?',
        '菓子の甘さと、甘くしない茶を対にする、とされます。',
        'The sweet of the confection is said to be paired with tea that is not sweetened.',
        '一般认为是把点心的甜和不加糖的茶配成一对。',
        '과자의 단맛과, 달게 하지 않은 차를 짝으로 한다고 합니다.', []],
      ['この菓子は、かなり甘いのが普通ですか？', 'Is this sweet usually very sweet?', '这种点心通常很甜吗？', '이 과자는 보통 꽤 단가요?',
        '和菓子は甘みがはっきりしているものが多い、とされます。塩気や苦みで区切る例もあります。',
        'Wagashi are said to often have a clear sweetness. Some examples are broken up by salt or bitterness.',
        '一般认为和菓子的甜味比较明确。也有用咸或苦来隔开的例子。',
        '화과자는 단맛이 분명한 것이 많다고 합니다. 짠맛이나 쓴맛으로 나누는 예도 있습니다.', []],
      ['練り切りは、何で形を作るのですか？', 'What is nerikiri said to be shaped from?', '练切是用什么造型的？', '네리키리는 무엇으로 모양을 내나요?',
        '白あんと求肥のような生地を合わせて形にする、と説明されます。',
        'It is explained as shaped from a dough such as white bean paste and gyūhi.',
        '一般解释为把白豆沙和求肥那样的面团合在一起造型。',
        '흰 앙과 규히 같은 반죽을 합쳐 모양을 낸다고 설명됩니다.', []],
      ['季節より早い形を出すのは、なぜだとされますか？', 'Why is a shape shown ahead of the season?', '为什么要提前做出下一季的形状？', '계절보다 이른 모양을 내는 것은 왜라고 하나요?',
        '次の季節を少し先に見せる、とされる趣向です。今の月だけを写す例ではありません。',
        'It is said to be a taste for showing the next season a little early. This example is not only a copy of the present month.',
        '这被看作稍稍提前展示下一个季节的趣味。它不是只摹写当前月份的例子。',
        '다음 계절을 조금 이르게 보여주는 뜻이라고 합니다. 지금의 달만 담는 예는 아닙니다.', []],
      ['この和菓子は、何でできていますか？', 'What is this wagashi made of?', '这块和菓子是用什么做的？', '이 화과자는 무엇으로 만들었나요?',
        '練り切りなら、白あんと求肥のような生地を合わせて形にする、とされます。その生地を、花や葉や月を思わせる形に仕立てる、と説明されます。',
        'Nerikiri, for instance, is said to be shaped from a dough such as white bean paste and gyūhi. That dough is explained as formed to suggest a flower, a leaf, or the moon.',
        '比如练切，一般认为是把白豆沙和求肥那样的面团合在一起造型。一般解释为，再把这种面团做成像花、叶子或月亮的形状。',
        '네리키리라면 흰 앙과 규히 같은 반죽을 합쳐 모양을 낸다고 합니다. 그 반죽을 꽃이나 잎이나 달을 떠올리게 하는 모양으로 만든다고 설명됩니다.', [1]],
      ['この和菓子は、どうやって食べるのですか？', 'How is this wagashi eaten?', '这块和菓子怎么吃？', '이 화과자는 어떻게 먹나요?',
        '菓子は一つずつ皿にのせて出され、甘くしないお茶と一緒に食べる、とされます。味の前に、形で今の月を目で見るように作られている、と説明されます。',
        'The sweet is said to be served one to a plate and eaten with unsweetened tea. It is explained as made so the month is seen in its shape before it is tasted.',
        '一般认为这种点心一盘一块地端上来，和不加糖的茶一起吃。一般解释为，它做得让人在尝味之前先从形状看出这个月。',
        '과자는 접시에 하나씩 올려 내고, 달게 하지 않은 차와 함께 먹는다고 합니다. 맛보기 전에 모양으로 지금의 달을 눈으로 보도록 만든다고 설명됩니다.', [1, 2]],
      ['「季節の菓子」は、どういうものですか？', 'What is the “seasonal sweet”?', '“季节点心”是什么样的东西？', '‘계절 과자’는 어떤 것인가요?',
        '花や葉や月を思わせる形に仕立てた、一つだけの菓子です。店は月ごとに形を変え、菓子が暦の役割もする、とされます。',
        'It is a single sweet shaped to suggest a flower, a leaf, or the moon. Shops are said to change the shape with the month, so the sweet also works as a calendar.',
        '这是做成像花、叶子或月亮形状的一块点心。一般认为店家每个月都换形状，点心也起着日历的作用。',
        '꽃이나 잎이나 달을 떠올리게 하는 모양으로 만든 과자 하나입니다. 가게는 달마다 모양을 바꾸고, 과자가 달력 역할도 한다고 합니다.', [1, 2]],
      ['「季節の菓子」は、どうやって形を作るのですか？', 'How is the “seasonal sweet” shaped?', '“季节点心”是怎么做出形状的？', '‘계절 과자’는 어떻게 모양을 내나요?',
        '花や葉や月を思わせる形に仕立てる、とされます。店は月ごとに形を変える、と説明されます。',
        'It is said to be formed to suggest a flower, a leaf, or the moon. Shops are explained as changing the shape with the month.',
        '一般认为是做成像花、叶子或月亮的形状。一般解释为店家每个月都换形状。',
        '꽃이나 잎이나 달을 떠올리게 하는 모양으로 만든다고 합니다. 가게는 달마다 모양을 바꾼다고 설명됩니다.', [1]],
      ['「季節の菓子」は、なぜこの形をしているのですか？', 'Why does the “seasonal sweet” look the way it does?', '“季节点心”为什么是这个形状？', '‘계절 과자’는 왜 이런 모양인가요?',
        '花や葉や月を思わせる形にして、いまの時季を目で見て分かるようにするため、と説明されます。味より先に、形で季節を伝える菓子だとされます。',
        'It is explained as shaped to suggest a flower, a leaf, or the moon, so the present season can be seen. The sweet is said to tell the season by its form before its taste.',
        '一般解释为，做成像花、叶子或月亮的形状，是为了让人一眼看出现在的时节。一般认为，它是先用形状、再用味道传达季节的点心。',
        '꽃이나 잎이나 달을 떠올리게 하는 모양으로 해서, 지금의 철을 눈으로 알 수 있게 하기 위해서라고 설명됩니다. 맛보다 먼저 모양으로 계절을 전하는 과자라고 합니다.', [2]],
      ['「取り皿」は、どういうものですか？', 'What is the “plate” under the sweet?', '“小盘子”是什么样的东西？', '‘앞접시’는 어떤 것인가요?',
        '菓子を一つ載せて出すための、小さな皿です。皿も出し方の一部で、菓子だけをそのまま出さない、とされます。',
        'It is a small dish for serving a single sweet. The plate is said to be part of the presentation, so the sweet is not served loose.',
        '这是用来盛一块点心端上来的小盘子。一般认为盘子也是上点心方式的一部分，不会把点心单独直接端出。',
        '과자 하나를 올려 내기 위한 작은 접시입니다. 접시도 내는 방식의 일부라서, 과자만 그대로 내지 않는다고 합니다.', [1, 2]],
      ['「取り皿」は、どうやって使われるのですか？', 'How is the “plate” used?', '“小盘子”是怎么用的？', '‘앞접시’는 어떻게 쓰이나요?',
        '菓子を一つ、この皿にのせて出す、とされます。皿は菓子の色が立つように選んだもので、菓子だけをそのまま出さない、と説明されます。',
        'A single sweet is said to be served on this plate. The plate is explained as chosen to set off the color of the sweet, so the sweet is not served loose.',
        '一般认为是把一块点心放在这只盘子上端出来。一般解释为，盘子是为衬托点心的颜色而选的，不会把点心单独直接端出。',
        '과자 하나를 이 접시에 올려 낸다고 합니다. 접시는 과자의 색이 돋보이도록 고른 것이라, 과자만 그대로 내지 않는다고 설명됩니다.', [1]],
      ['「取り皿」は、なぜこの色や形なのですか？', 'Why does the “plate” have this color and shape?', '“小盘子”为什么是这种颜色和形状？', '‘앞접시’는 왜 이런 색과 모양인가요?',
        '小さいのは菓子を一つ載せて出すため、色は菓子の色が立つように選ぶため、とされます。皿も出し方の一部だと説明されます。',
        'It is said to be small because it holds a single sweet, and its color is chosen to set off the color of the sweet. The plate is explained as part of the presentation.',
        '一般认为，盘子小是因为只盛一块点心，颜色是为了衬托点心的颜色而选的。盘子被解释为上点心方式的一部分。',
        '작은 것은 과자 하나를 올려 내기 위해서이고, 색은 과자의 색이 돋보이도록 고르기 때문이라고 합니다. 접시도 내는 방식의 일부라고 설명됩니다.', [1]],
    ]),
    izakaya: packSubject(LQ(
      '席に着くと先に出てくるこの小皿は、何ですか？',
      'What is this small dish that comes out first, right after sitting down?',
      '一坐下就先端上来的这个小碟，是什么？',
      '자리에 앉으면 먼저 나오는 이 작은 접시는 무엇인가요?'
    ), [
      ['席に着くと先に出てくるこの小皿は、何ですか？', 'What is this small dish that comes out first, right after sitting down?', '一坐下就先端上来的这个小碟，是什么？', '자리에 앉으면 먼저 나오는 이 작은 접시는 무엇인가요?',
        'この小皿は、居酒屋で席に着くと注文の前に出る一皿で、お通しと呼ばれる、とされます。席に着いた合図になる、とされる店があります。',
        'This small dish is said to be the otōshi, the plate an izakaya brings after sitting down and before ordering. Some places are said to serve it as the sign that the seat is taken.',
        '这一小碟据说是居酒屋在客人坐下后、点单前先上的“座位小菜”。有的店据说把它当作坐下的信号。',
        '이 작은 접시는 이자카야에서 자리에 앉으면 주문 전에 나오는 한 접시로, 오토시라고 부른다고 합니다. 자리에 앉았다는 신호가 된다고 하는 가게가 있습니다.', [1, 2]],
      ['居酒屋の最初の一皿は、無料ですか？', 'Is the first izakaya plate free?', '居酒屋的第一碟是免费的吗？', '이자카야의 첫 접시는 무료인가요?',
        '無料の店も、代金に入る店もある、とされます。この例示では、確認してから手をつける話です。',
        'Some places are said to include it free, and some to charge. This example is about asking before you start.',
        '有的店说是免费的，有的会计入账单。这个示例是说先确认再动筷。',
        '무료인 가게도 있고, 값에 포함되는 가게도 있다고 합니다. 이 예시는 확인하고 나서 손을 대는 이야기입니다.', [3, 4]],
      ['居酒屋では、なぜ小さい皿を何枚も頼むのですか？', 'Why order several small plates at an izakaya?', '为什么在居酒屋要点好几小碟？', '이자카야에서는 왜 작은 접시를 여러 개 시키나요?',
        '料理を分けて食べる形だとされます。一人一品を完結させる例ではありません。',
        'The dishes are said to be for sharing. This example is not one finished plate per person.',
        '一般认为菜是分着吃的。它不是每人一份吃完的例子。',
        '음식을 나눠 먹는 형태라고 합니다. 한 사람이 한 가지를 끝내는 예는 아닙니다.', [5, 6]],
      ['最初に出た皿は、断ってよいのですか？', 'Can you refuse the first plate?', '最先上的那碟可以拒绝吗？', '먼저 나온 접시는 거절해도 되나요?',
        '断ってよい、とされる店があります。出されたものを必ず食べる決まり、という例ではありません。',
        'Some places are said to let you refuse it. This example is not a rule that you must eat whatever arrives.',
        '有的店说可以拒绝。它不是“上了就必须吃”的例子。',
        '거절해도 된다고 하는 가게가 있습니다. 나온 것은 반드시 먹어야 한다는 예의 예는 아닙니다.', []],
      ['席料は、何の代金なのですか？', 'What is the seat charge said to pay for?', '座位费据说是什么的费用？', '자리 요금은 무엇의 값인가요?',
        '席料は、席と突き出しのようなものに対する代金だと説明されることが多いです。店の表示を見る例です。',
        'The seat charge is often explained as the price of the seat and a small first plate. This example is about reading the shop’s notice.',
        '座位费多被解释为座位和一小碟先上菜的费用。这个示例是说要看店里的标示。',
        '자리 요금은 자리와 오도시 같은 것에 대한 값이라고 설명되는 경우가 많습니다. 가게의 표시를 보는 예입니다.', []],
      ['注文は、まとめて頼むのですか？', 'Do you order everything at once?', '是一次把菜都点齐吗？', '주문은 한꺼번에 하나요?',
        '少しずつ追加する頼み方もある、とされます。最初に全部を決めない例です。',
        'It is also said that you can add orders little by little. This example is about not deciding everything first.',
        '也有一点点追加的点法。这是一开始不定完全部的例子。',
        '조금씩 추가해서 시키는 방법도 있다고 합니다. 처음에 전부를 정하지 않는 예입니다.', []],
      ['乾杯のあと、何から手をつけますか？', 'After the toast, what do you start with?', '干杯之后先动哪一碟？', '건배 다음에는 무엇부터 먹나요?',
        '共有の皿は、取り分けてから自分の分を食べる、とされることが多いです。',
        'A shared plate is often said to be portioned out before you eat your own share.',
        '共享的碟子多被说成先分好，再吃自己的那份。',
        '함께 먹는 접시는 덜어 놓고 자기 몫을 먹는다고 하는 경우가 많습니다.', []],
      ['この居酒屋の料理は、どういうものですか？', 'What kind of food does this izakaya serve?', '这家居酒屋的菜是什么样的？', '이 이자카야의 음식은 어떤 것인가요?',
        '飲み物と一緒に少しずつつまむ、小さな皿の料理が中心だとされます。料理は分けて食べるもの、と説明されます。',
        'The food is said to center on small plates picked at little by little with drinks. The dishes are explained as meant for sharing.',
        '一般认为以配着饮品一点点吃的小碟菜为主。菜被解释为是分着吃的。',
        '음료와 함께 조금씩 집어 먹는 작은 접시 요리가 중심이라고 합니다. 음식은 나눠 먹는 것이라고 설명됩니다.', [1, 2]],
      ['この居酒屋では、どうやって注文するのですか？', 'How is food ordered at this izakaya?', '在这家居酒屋怎么点菜？', '이 이자카야에서는 어떻게 주문하나요?',
        'メニューから何品かを選んで頼み、少しずつ追加する頼み方もある、とされます。注文の前には、席に着いた合図の小さな一皿が出る、とされます。',
        'A few dishes are said to be picked from the menu, and orders can also be added little by little. Before ordering, a small plate is said to arrive as the sign that the seat is taken.',
        '一般认为是从菜单里选几样来点，也有一点点追加的点法。一般认为在点单之前，会先上一小碟，作为坐下的信号。',
        '메뉴에서 몇 가지를 골라 시키고, 조금씩 추가해서 시키는 방법도 있다고 합니다. 주문 전에는 자리에 앉았다는 신호로 작은 한 접시가 나온다고 합니다.', [1]],
      ['「メニュー」は、どういうものですか？', 'What kind of thing is the “menu” here?', '“菜单”是什么样的东西？', '‘메뉴’는 어떤 것인가요?',
        '小さな料理と飲み物を書いた、手書きか印刷の品書きです。その店で頼める、小さな皿の料理を書いたものだとされます。',
        'It is a handwritten or printed list of small dishes and drinks. It is said to list the small plates that can be ordered there.',
        '这是写着小菜和饮品的手写或印刷的单子。一般认为上面写的是这家店能点的小碟菜。',
        '작은 요리와 음료를 적은, 손으로 쓰거나 인쇄한 차림표입니다. 그 가게에서 시킬 수 있는 작은 접시 요리를 적은 것이라고 합니다.', [1, 2]],
      ['「メニュー」は、どうやって使うのですか？', 'How is the “menu” used?', '“菜单”怎么用？', '‘메뉴’는 어떻게 쓰나요?',
        '品書きの中から何品かを選び、店の人に伝えて使います。選んだ料理は、分けて食べるものだとされます。',
        'Several dishes are picked from the list and passed on to the staff. The dishes chosen are said to be meant for sharing.',
        '从单子里选几样菜，告诉店员就行。一般认为点来的菜是分着吃的。',
        '차림표에서 몇 가지를 골라 가게 사람에게 전하는 식으로 씁니다. 고른 음식은 나눠 먹는 것이라고 합니다.', [1]],
      ['「メニュー」は、なぜ小さな料理が多いのですか？', 'Why does the “menu” list so many small dishes?', '“菜单”上为什么小菜特别多？', '‘메뉴’에는 왜 작은 요리가 많나요?',
        '飲みながら少しずつ何品も食べる店だから、と説明されます。一品を決め打ちするより、小さい皿を何枚か頼むのがこの店の食べ方だとされます。',
        'It is explained by the way these places are used: many dishes eaten a little at a time while drinking. Ordering a few small plates rather than one main is said to be the usual way to eat here.',
        '一般解释为，这是边喝边一点点吃好几样菜的店。比起只点一道主菜，点几小碟被看作这里的吃法。',
        '마시면서 조금씩 여러 가지를 먹는 가게이기 때문이라고 설명됩니다. 한 가지를 정해 시키기보다 작은 접시를 몇 개 시키는 것이 이 가게의 먹는 방식이라고 합니다.', [1]],
      ['「お通し（席に着いた合図）」は、どういうものですか？', 'What is the “first small plate”?', '“先上的小碟”是什么样的东西？', '‘먼저 나오는 작은 접시’는 어떤 것인가요?',
        '席に着くと、注文の前に出る小さな一皿です。中身は店が決めて出すもので、客が選ぶものではない、とされます。',
        'It is a small dish brought as soon as people sit, before ordering. Its contents are said to be decided by the shop, not chosen by the guest.',
        '这是一坐下、还没点单就先端上来的小碟。据说里面的菜由店里决定，不是客人挑的。',
        '자리에 앉으면 주문 전에 나오는 작은 한 접시입니다. 내용은 가게가 정해서 내는 것이고, 손님이 고르는 것은 아니라고 합니다.', [1, 2]],
      ['「お通し（席に着いた合図）」は、どうやって食べるのですか？', 'How is the “first small plate” eaten?', '“先上的小碟”怎么吃？', '‘먼저 나오는 작은 접시’는 어떻게 먹나요?',
        '注文の前に出てくる、最初の一皿として口にする、とされます。席料を、食べられる形にしたものだと説明されます。',
        'It is said to be eaten as the first plate, brought before anyone orders. It is explained as a seat charge in edible form.',
        '一般认为它是点单前先上来、最先入口的一碟。它被解释为把座位费做成能吃的形式。',
        '주문 전에 나오는 첫 한 접시로 먹는다고 합니다. 자리 요금을 먹을 수 있는 형태로 한 것이라고 설명됩니다.', [1]],
      ['「お通し（席に着いた合図）」は、なぜ小さな一皿なのですか？', 'Why is the “first small plate” so small?', '“先上的小碟”为什么只有一小碟？', '‘먼저 나오는 작은 접시’는 왜 작은 한 접시인가요?',
        '注文の前に出る、席に着いた合図の一皿だから、とされます。席料を食べられる形にしたもので、中身は店が決めて出す、と説明されます。',
        'It is said to be small because it is the plate that arrives before ordering, as the sign that the seat is taken. It is explained as a seat charge in edible form, with the contents decided by the shop.',
        '一般认为，因为它是点单前先上的一碟，是坐下的信号。它被解释为把座位费做成能吃的形式，里面的菜由店里决定。',
        '주문 전에 나오는, 자리에 앉았다는 신호의 한 접시이기 때문이라고 합니다. 자리 요금을 먹을 수 있는 형태로 한 것이고, 내용은 가게가 정해서 낸다고 설명됩니다.', [2]],
    ]),
    tendon: packSubject(LQ(
      'なぜ天丼は、丼ひとつで食べるようになったのでしょうか？',
      'Why did tendon come to be eaten as one bowl?',
      '为什么天丼变成用一只丼吃？',
      '덴돈은 왜 그릇 하나로 먹게 되었나요?'
    ), [
      ['なぜ天丼は、丼ひとつで食べるようになったのでしょうか？', 'Why did tendon come to be eaten as one bowl?', '为什么天丼变成用一只丼吃？', '덴돈은 왜 그릇 하나로 먹게 되었나요?',
        'これは天丼の例示です。天ぷらをご飯にのせ、甘辛いタレをかけた丼ひとつ、とされます。',
        'This example is tendon. It is said to be tempura set over rice in one bowl with a sweet-savory sauce.',
        '这是天丼的示例。一般认为是把天妇罗放在米饭上，浇上甜咸酱的一碗。',
        '이것은 덴돈의 예시입니다. 덴푸라를 밥 위에 올리고, 달콤짭짤한 장을 끼얹은 그릇 하나라고 합니다.', [1, 2]],
      ['天丼のタレは、なぜ甘辛いのですか？', 'Why is the tendon sauce sweet and savory?', '为什么天丼的酱又甜又咸？', '덴돈의 소스는 왜 달콤짭짤한가요?',
        'タレは、醤油・みりん・出汁を合わせて甘辛くする、と説明されます。配合は店ごとに違い、継ぎ足して使い続ける店もあるとされます。',
        'The sauce is explained as soy sauce, mirin and dashi combined into a sweet-savory blend. The blend differs by shop, and some shops are said to keep topping up the same sauce.',
        '酱汁被解释为把酱油、味醂和高汤调在一起，做成甜咸味。配方每家店不同，据说也有店会不断添加、一直沿用。',
        '소스는 간장, 미림, 다시를 섞어 달콤짭짤하게 만든다고 설명됩니다. 배합은 가게마다 다르고, 계속 덧부어 쓰는 가게도 있다고 합니다.', [3, 4], {
          /* TENPRA のパックのタレは「天つゆベース」。材料と継ぎ足しは書かれていない。 */
          'sample-tempura-01': LQ(
            'この例示の天丼のタレは、天つゆをもとにした甘辛いタレと説明されています。何を合わせて甘辛くしているかは、この例示には書かれていません。',
            'In this example, the tendon sauce is described as a sweet-savory sauce based on tentsuyu. What goes into it to make it sweet and savory is not written in this example.',
            '这个示例把天丼的酱汁说明为以天汁为基底的甜咸酱汁。具体用什么调成甜咸味，这个示例里没有写。',
            '이 예시에서 덴돈의 소스는 덴쓰유를 바탕으로 한 달콤짭짤한 소스라고 설명합니다. 무엇을 섞어 달콤짭짤하게 만드는지는 이 예시에 적혀 있지 않습니다.'
          ),
        }],
      ['天ぷらと天丼は、どう違うのですか？', 'How is tempura different from tendon?', '天妇罗和天丼有什么不同？', '덴푸라와 덴돈은 어떻게 다른가요?',
        '天ぷらは揚げたもの、天丼はそれをご飯にのせた丼、と区別されます。',
        'Tempura is said to be the fried food, and tendon the bowl of rice with that food on it.',
        '天妇罗被看作炸好的东西，天丼是把它放在米饭上的丼。',
        '덴푸라는 튀긴 것, 덴돈은 그것을 밥 위에 올린 덮밥으로 구분됩니다.', [5, 6]],
      ['天丼の上には、どんな野菜が多いですか？', 'Which vegetables are usually on a tendon?', '天丼上面通常有哪些蔬菜？', '덴돈 위에는 어떤 채소가 많나요?',
        '季節の野菜を揚げる、とされることが多いです。決まった一種類、という例ではありません。',
        'Seasonal vegetables are often said to be fried for it. This example is not one fixed vegetable.',
        '多说会炸当季的蔬菜。它不是固定某一种蔬菜的例子。',
        '제철 채소를 튀긴다고 하는 경우가 많습니다. 정해진 한 가지인 예는 아닙니다.', []],
      ['タレは、食べる前にかけるのですか？', 'Is the sauce poured on before you eat?', '酱是在吃之前浇上的吗？', '소스는 먹기 전에 끼얹나요?',
        'この例示の天丼は、甘辛いタレを「かけた」丼と説明されています。店で先にかけて出すか、別に添えて自分でかけるかは店ごとに違い、この例示では決めていません。',
        'This example describes tendon as a bowl with a sweet-savory sauce on it. Whether the shop pours the sauce before serving or puts it on the side for you differs by shop, and this example does not decide it.',
        '这个示例把天丼说明为“淋上”甜咸酱汁的一碗。是店里先浇好再端上来，还是另外附上由自己浇，每家店不同，这个示例没有定下来。',
        '이 예시의 덴돈은 달콤짭짤한 소스를 ‘끼얹은’ 덮밥이라고 설명합니다. 가게에서 먼저 끼얹어 내는지, 따로 곁들여 직접 끼얹는지는 가게마다 다르고, 이 예시에서는 정하지 않았습니다.', [], {
          /* TENDN5 のパック: 「温かい甘辛ダレを回しかけた一杯」「poured over the top」 */
          'demo-tempura-01': LQ(
            'この天丼は、温かい甘辛いタレを回しかけた一杯と説明されています。タレは、ご飯にのせた天ぷらの上から回しかけてあります。',
            'This tendon is described as a bowl glazed with a warm sweet-savory sauce. The sauce is poured over the top of the tempura on the rice.',
            '这碗天丼被说明为浇了一圈温热甜咸酱汁的一碗。酱汁是从米饭上的天妇罗上面浇了一圈。',
            '이 덴돈은 따뜻한 달콤짭짤한 소스를 둘러 끼얹은 한 그릇이라고 설명합니다. 소스는 밥 위에 올린 덴푸라 위로 둘러 끼얹어 있습니다.'
          ),
        }],
      ['天丼は、いつ頃の食べ物だとされますか？', 'When is tendon said to date from?', '天丼一般被认为是什么时候的食物？', '덴돈은 언제쯤의 음식이라고 하나요?',
        '江戸の町で手早く食べる形として広まった、と説明されます。正確な一年をこの例示では決めません。',
        'It is explained as having spread as a quick meal in the city of Edo. This example does not fix one year.',
        '它被解释为在江户城里作为一种吃得快的形式传开。这个示例不确定具体的年份。',
        '에도의 거리에서 빨리 먹는 형태로 퍼졌다고 설명됩니다. 이 예시에서는 정확한 한 해를 정하지 않습니다.', []],
      ['海老は、何本のることが多いですか？', 'How many shrimp are often on it?', '上面通常有几只虾？', '새우는 몇 마리가 자주 올라가나요?',
        'この例示には海老がのることだけが書かれていて、何本かは書かれていません。何本のせるかは店ごとの決めごとです。',
        'This example only says that shrimp go on it; it does not say how many. How many shrimp to put on is each shop’s own choice.',
        '这个示例只写了上面有虾，没有写几只。放几只虾是每家店自己定的。',
        '이 예시에는 새우가 올라간다는 것만 적혀 있고, 몇 마리인지는 적혀 있지 않습니다. 몇 마리를 올릴지는 가게마다 정합니다.', [], {
          /* TENDN5 のパック: 「海老2本と季節野菜3種」「Two shrimp and three seasonal vegetables」 */
          'demo-tempura-01': LQ(
            'この天丼には、海老2本と季節野菜3種の天ぷらがのっています。',
            'This tendon has two shrimp and three kinds of seasonal vegetables on it, as tempura.',
            '这碗天丼上放着两只虾和三种时令蔬菜的天妇罗。',
            '이 덴돈에는 새우 두 마리와 제철 채소 세 가지의 덴푸라가 올라가 있습니다.'
          ),
        }],
      /* [7] TENDN5（demo-tempura-01/tendon）の hook。答えはパックの extended_translation だけで書く。 */
      ['この天丼の上には、何がのっていますか？', 'What is on top of this tendon?', '这碗天丼上面放着什么？', '이 덴돈 위에는 무엇이 올라가 있나요?',
        '海老2本と季節野菜3種の天ぷらが、ご飯の上にのっています。その上から、温かい甘辛いタレが回しかけてあります。江戸時代に、働く人々の手早い食事として生まれた丼とされます。',
        'Two shrimp and three kinds of seasonal vegetables, fried as tempura, sit on the rice. A warm sweet-savory sauce is poured over the top. The bowl is said to have begun in the Edo period as a quick meal for working people.',
        '米饭上放着两只虾和三种时令蔬菜的天妇罗。上面浇了一圈温热的甜咸酱汁。一般认为，这种盖饭起源于江户时代，是劳动者快速吃完的一餐。',
        '밥 위에 새우 두 마리와 제철 채소 세 가지의 덴푸라가 올라가 있습니다. 그 위에 따뜻한 달콤짭짤한 소스를 둘러 끼얹었습니다. 에도 시대에 일하는 사람들의 빠른 식사로 생겨난 덮밥이라고 합니다.', [1, 2]],
      /* [8] TENPRA（sample-tempura-01/tendon）の hook。sample パックに無い数は書かない。 */
      ['この天丼は、どういう料理ですか？', 'What kind of dish is this tendon?', '这碗天丼是什么样的料理？', '이 덴돈은 어떤 요리인가요?',
        '海老と季節野菜の天ぷらをご飯にのせ、天つゆをもとにした甘辛いタレをかけた丼です。手早く食べられて満足できる、昼食の定番とされます。江戸時代に、働く人々の立ち食いとして生まれたとされます。',
        'It is a bowl of rice topped with shrimp and seasonal vegetable tempura, with a sweet-savory sauce based on tentsuyu. It is said to be a quick, filling lunch staple. It is said to have started in the Edo period as stand-up food for working people.',
        '这是把虾和时令蔬菜天妇罗放在米饭上，再淋上以天汁为基底的甜咸酱汁的盖饭。一般认为它快捷又让人吃得满足，是午餐的经典选择。据说它起源于江户时代，是劳动者站着吃的食物。',
        '새우와 제철 채소 덴푸라를 밥 위에 올리고, 덴쓰유를 바탕으로 한 달콤짭짤한 소스를 끼얹은 덮밥입니다. 빨리 먹을 수 있고 든든한 점심의 단골 메뉴라고 합니다. 에도 시대에 일하는 사람들이 서서 먹던 음식으로 생겨났다고 합니다.', [1, 2]],
    ]),
    /* EBTST7（demo-tempura-01/ebi-teishoku）の hook 用。パックの見本で、DEMO_SAMPLES の入口は持たない。 */
    teishoku: packSubject(LQ(
      'この定食には、何がついていますか？',
      'What comes with this teishoku?',
      '这份定食配有什么？',
      '이 정식에는 무엇이 함께 나오나요?'
    ), [
      ['この定食には、何がついていますか？', 'What comes with this teishoku?', '这份定食配有什么？', '이 정식에는 무엇이 함께 나오나요?',
        '海老3本と季節野菜の天ぷらに、ご飯・味噌汁・漬物がつきます。それぞれ小さな器に分けて、一枚の盆に揃えてあります。主菜を中心に、食事全体が完結する形です。',
        'Three shrimp and seasonal vegetables as tempura come with rice, miso soup and pickles. Each is in its own small dish, set together on one tray. The meal is built around one main dish and is complete on its own.',
        '三只虾和时令蔬菜的天妇罗，配上米饭、味噌汤和腌菜。每样都分装在小碟里，一起摆在一个托盘上。这是以主菜为中心、整顿饭自成一体的形式。',
        '새우 세 마리와 제철 채소 덴푸라에 밥, 된장국, 절임 반찬이 함께 나옵니다. 각각 작은 그릇에 나누어 한 쟁반에 갖추어 놓습니다. 주요리를 중심으로 식사 전체가 완결되는 형태입니다.', [1, 2]],
      ['定食は、どういう食事の形ですか？', 'What kind of meal format is a teishoku?', '定食是什么样的用餐形式？', '정식은 어떤 식사 형태인가요?',
        '主菜を中心に、ご飯・味噌汁・漬物を一揃いにした形式です。少しずつ多品目を揃えて、食事として完結させる考え方とされます。',
        'It is a format that sets a main dish together with rice, miso soup and pickles. The idea is said to be a little of many things, arranged so the meal is complete.',
        '这是以主菜为中心，把米饭、味噌汤和腌菜配成一套的形式。一般认为，它的想法是每样少一点、品种多一些，让一顿饭完整。',
        '주요리를 중심으로 밥, 된장국, 절임 반찬을 한 벌로 갖춘 형식입니다. 여러 가지를 조금씩 갖추어 식사를 완결시키는 생각이라고 합니다.', [3, 4]],
      ['この定食は、どんな順番で食べるのですか？', 'In what order is this teishoku eaten?', '这份定食按什么顺序吃？', '이 정식은 어떤 순서로 먹나요?',
        '天ぷら一口、ご飯少し、味噌汁一口と、盆の上を回るように食べるのが一般的とされます。厳密な決まりはありません。',
        'A common rhythm is said to be a bite of tempura, a little rice, then a sip of miso soup, moving around the tray. There is no strict rule.',
        '一般认为，常见的吃法是一口天妇罗、一点米饭、一口味噌汤，在托盘上轮流着吃。并没有严格的规定。',
        '덴푸라 한 입, 밥 조금, 된장국 한 모금처럼 쟁반 위를 돌듯이 먹는 것이 일반적이라고 합니다. 엄격한 규칙은 없습니다.', [5, 6]],
      ['なぜ味噌汁と漬物までついているのですか？', 'Why does it include miso soup and pickles?', '为什么还配有味噌汤和腌菜？', '왜 된장국과 절임 반찬까지 함께 나오나요?',
        '汁物と漬物も、定食という一つの構成の一部だからとされます。おまけではなく、盆の上で食事を完結させるための品と説明されます。',
        'The soup and pickles are said to be part of the teishoku as one composition. They are explained as pieces that complete the meal on the tray, not extras.',
        '一般认为，汤和腌菜也是定食这一整体构成的一部分。它们被解释为在托盘上让一顿饭完整的菜品，而不是附赠。',
        '국과 절임 반찬도 정식이라는 하나의 구성의 일부이기 때문이라고 합니다. 덤이 아니라, 쟁반 위에서 식사를 완결시키는 요소로 설명됩니다.', []],
      ['定食の形を知っていると、何が分かりますか？', 'What does the teishoku format tell a diner in advance?', '了解定食的形式，能知道什么？', '정식의 형태를 알면 무엇을 알 수 있나요?',
        '注文の前に、何が出てくるかが分かります。主菜・ご飯・味噌汁・漬物が揃って出る、という見通しが立つためです。定食は日本の外食の標準的な形とされます。',
        'It shows what will arrive before ordering. A main dish, rice, miso soup and pickles can be expected to come together. Teishoku is said to be the standard format of everyday eating out in Japan.',
        '点单之前就能知道会端上来什么。可以预料主菜、米饭、味噌汤和腌菜会一起上桌。一般认为，定食是日本日常外食的标准形式。',
        '주문하기 전에 무엇이 나올지 알 수 있습니다. 주요리, 밥, 된장국, 절임 반찬이 함께 나온다고 예상할 수 있기 때문입니다. 정식은 일본 외식의 표준적인 형태라고 합니다.', []],
      ['なぜご飯は味付けされていないのですか？', 'Why is the rice served plain?', '为什么米饭不调味？', '왜 밥에는 간을 하지 않나요?',
        '揚げ物の合間に、口を整える役目があるからとされます。天ぷらの一口ごとに、白いご飯で口の中を一度整える、と説明されます。',
        'It is said to be plain because it resets the palate between bites of fried food. The white rice is explained as a pause between bites of tempura.',
        '一般认为，米饭的作用是在吃炸物的间隙让口中清爽。白米饭被解释为每口天妇罗之间的调整。',
        '튀김 사이사이에 입안을 정리하는 역할이 있기 때문이라고 합니다. 덴푸라 한 입마다 흰밥으로 입안을 한 번 정리한다고 설명됩니다.', []],
      ['味噌汁は、いつ飲むのですか？', 'When is the miso soup sipped?', '味噌汤在什么时候喝？', '된장국은 언제 마시나요?',
        '厳密な決まりはありませんが、天ぷら一口、ご飯少し、味噌汁一口と、盆の上を回るように食べるのが一般的とされます。味噌汁も、その流れの中で一口ずつ飲みます。',
        'There is no strict rule, but a common rhythm is said to be a bite of tempura, a little rice, then a sip of miso soup, moving around the tray. The miso soup is sipped as part of that rhythm.',
        '没有严格的规定，但一般认为，常见的吃法是一口天妇罗、一点米饭、一口味噌汤，在托盘上轮流着吃。味噌汤也是在这个节奏里一口一口地喝。',
        '엄격한 규칙은 없지만, 덴푸라 한 입, 밥 조금, 된장국 한 모금처럼 쟁반 위를 돌듯이 먹는 것이 일반적이라고 합니다. 된장국도 그 흐름 속에서 한 모금씩 마십니다.', []],
    ]),
  };
  /* パックの hook 用の見本（DEMO_SAMPLES の入口を持たない）。SAMPLE_IDS はそれ以外。 */
  var PACK_SUBJECT_IDS = ['tendon', 'teishoku'];
  var SAMPLE_IDS = Object.keys(SAMPLE_SUBJECTS).filter(function (id) { return PACK_SUBJECT_IDS.indexOf(id) === -1; });
  /* 施設のパックの curiosity_hook（タグの「問い」）からそのまま辿る行。答えはそのパックの本文だけで書いてある。
     施設 id → [見本 id, replies の添字]。出典の「登録情報」は、この行と byFacility の回答にだけ付ける。 */
  var PACK_HOOK_ROWS = {
    'demo-tempura-01': [['tendon', 7], ['teishoku', 0]], // TENDN5, EBTST7
    'sample-tempura-01': [['tendon', 8]], // TENPRA
  };

  function isPackHookReply(id, row, reply, facilityId) {
    var list = facilityId && Object.prototype.hasOwnProperty.call(PACK_HOOK_ROWS, facilityId) ? PACK_HOOK_ROWS[facilityId] : [];
    for (var i = 0; i < list.length; i++) {
      if (list[i][0] === id && row.replies[list[i][1]] === reply) return true;
    }
    return false;
  }

  function normQ(s) {
    return String(s || '').replace(/\s+/g, ' ').trim();
  }

  function sameQ(a, b) {
    var left = normQ(a);
    var right = normQ(b);
    return !!left && left === right;
  }

  function replyMatches(reply, question) {
    var q = reply && reply.q;
    if (!q) return false;
    return sameQ(q.ja, question) || sameQ(q.en, question) || sameQ(q.zh, question) || sameQ(q.ko, question);
  }

  function findReply(row, question) {
    var list = row && row.replies;
    if (!list) return null;
    for (var i = 0; i < list.length; i++) {
      if (replyMatches(list[i], question)) return list[i];
    }
    return null;
  }

  function chipOf(reply) {
    return { q: reply.q.en, q_ja: reply.q.ja, q_zh: reply.q.zh, q_ko: reply.q.ko };
  }

  function chipsForDepth(bank, depth) {
    var start = (Math.max(1, Number(depth) || 1) - 1) * 2;
    var out = [];
    if (!bank || !bank.length) return out;
    for (var i = 0; i < 2; i++) out.push(bank[(start + i) % bank.length]);
    return out;
  }

  function shiftLabelOffButton(label, button) {
    if (!label || !button) return { dx: 0, dy: 0 };
    var gap = 0.06;
    var left = label.cx - label.hw;
    var right = label.cx + label.hw;
    var bottom = label.cy - label.hh;
    var top = label.cy + label.hh;
    var hits = right > button.minX && left < button.maxX && top > button.minY && bottom < button.maxY;
    if (!hits) return { dx: 0, dy: 0 };
    return { dx: (button.minX - gap) - right, dy: 0 };
  }

  function sampleHooks(id) {
    var row = SAMPLE_SUBJECTS[id];
    return row ? row.hooks : null;
  }

  function subjectFor(question, sampleId) {
    var q = String(question || '');
    if (sampleId && SAMPLE_SUBJECTS[sampleId] && findReply(SAMPLE_SUBJECTS[sampleId], q)) return sampleId;
    var ids = Object.keys(SAMPLE_SUBJECTS);
    for (var i = 0; i < ids.length; i++) {
      if (findReply(SAMPLE_SUBJECTS[ids[i]], q)) return ids[i];
      var hooks = SAMPLE_SUBJECTS[ids[i]].hooks;
      if (hooks && (sameQ(hooks.ja, q) || sameQ(hooks.en, q) || sameQ(hooks.zh, q) || sameQ(hooks.ko, q))) return ids[i];
    }
    return '';
  }

  /* 入口ごとの最初の質問。replies の 7, 8 がシーン入口、9〜11 がタグ0、12〜14 がタグ1、15〜17 がタグ2。
     タグの行は「この問いを深掘りする」をタグを選んで押したときに使う（demoTagEntry）。
     15〜17 は replies を 18 行持つ見本（いまは bear だけ）にしかない。demoTagCount は組の最後の行があるかで数えるので、
     他の見本はタグ2つのまま。 */
  var ENTRY_SCENE = [7, 8];
  var ENTRY_TAG = [[9, 10, 11], [12, 13, 14], [15, 16, 17]];
  /* パックの見本（tendon・teishoku）で、タグを選んで「この問いを深掘りする」を押したときに最初に聞く行。
     施設 id → 見本 id → タグの順（パックの tags の並び）ごとの replies の添字。
     TENDN5: [天丼, タレ] → [hook の行, タレの行]。EBTST7: [定食, 食べ方]。TENPRA: [天丼]。 */
  var PACK_TAG_ROWS = {
    'demo-tempura-01': { tendon: [7, 1], teishoku: [1, 2] },
    'sample-tempura-01': { tendon: [8] },
  };

  function hasDemoEntries(sampleId) {
    return SAMPLE_IDS.indexOf(String(sampleId || '')) !== -1;
  }

  function demoTagCount(sampleId) {
    if (!hasDemoEntries(sampleId)) return 0;
    var replies = SAMPLE_SUBJECTS[sampleId].replies;
    return ENTRY_TAG.filter(function (rows) { return !!replies[rows[rows.length - 1]]; }).length;
  }

  function demoEntryChips(sampleId, origin) {
    if (!hasDemoEntries(sampleId) || origin !== 'scene') return [];
    var replies = SAMPLE_SUBJECTS[sampleId].replies;
    var out = [];
    ENTRY_SCENE.forEach(function (i) { if (replies[i]) out.push(chipOf(replies[i])); });
    return out;
  }

  /* タグを選んで「この問いを深掘りする」を押したときの、用意した質問。
     first: 最初に聞く質問。follow: 最初の答えのあとに出す、同じタグの残りの質問。
     見本（SAMPLE_IDS）は ENTRY_TAG、パックの見本は PACK_TAG_ROWS（施設ごと）。無ければ null（フックの問いのまま聞く）。 */
  function demoTagEntry(subjectId, tagIndex, facilityId) {
    var index = Number(tagIndex);
    if (tagIndex === null || tagIndex === undefined || tagIndex === '' || !Number.isInteger(index) || index < 0) return null;
    var row = Object.prototype.hasOwnProperty.call(SAMPLE_SUBJECTS, subjectId) ? SAMPLE_SUBJECTS[subjectId] : null;
    if (!row) return null;
    var rows = null;
    if (hasDemoEntries(subjectId)) {
      if (index < demoTagCount(subjectId)) rows = ENTRY_TAG[index];
    } else {
      var byFacility = facilityId && Object.prototype.hasOwnProperty.call(PACK_TAG_ROWS, facilityId) ? PACK_TAG_ROWS[facilityId] : null;
      var list = byFacility && Object.prototype.hasOwnProperty.call(byFacility, subjectId) ? byFacility[subjectId] : null;
      if (list && list[index] !== undefined) rows = [list[index]];
    }
    if (!rows || !row.replies[rows[0]]) return null;
    return {
      first: chipOf(row.replies[rows[0]]),
      follow: rows.slice(1).filter(function (i) { return !!row.replies[i]; }).map(function (i) { return chipOf(row.replies[i]); }),
    };
  }

  /* 深掘りの候補が、それまでに聞いた質問を外して0件になったときに補う、まだ聞いていない用意した質問。
     聞いた質問の行から next を辿って届く行を近い順に、それでも無ければ見本の入口の行（シーン・タグ）を使う。
     asked: それまでに聞いた質問の文（どの言語でもよい）。isAsked(chip): 質問シート側の照合（任意。無ければ文の一致） */
  function demoUnaskedChips(subjectId, asked, isAsked, limit) {
    var row = Object.prototype.hasOwnProperty.call(SAMPLE_SUBJECTS, subjectId) ? SAMPLE_SUBJECTS[subjectId] : null;
    if (!row) return [];
    var max = limit || 2;
    var list = (asked || []).map(String);
    var askedChip = typeof isAsked === 'function' ? isAsked : function (chip) {
      return list.some(function (q) { return sameQ(chip.q, q) || sameQ(chip.q_ja, q) || sameQ(chip.q_zh, q) || sameQ(chip.q_ko, q); });
    };
    var replies = row.replies;
    var order = [];
    var seen = {};
    var queue = [];
    replies.forEach(function (reply, i) {
      if (list.some(function (q) { return replyMatches(reply, q); })) { seen[i] = true; queue.push(i); }
    });
    while (queue.length) {
      var at = queue.shift();
      (replies[at].next || []).forEach(function (i) {
        if (seen[i] || !replies[i]) return;
        seen[i] = true;
        order.push(i);
        queue.push(i);
      });
    }
    if (hasDemoEntries(subjectId)) {
      ENTRY_SCENE.concat.apply(ENTRY_SCENE, ENTRY_TAG).forEach(function (i) {
        if (!seen[i] && replies[i]) { seen[i] = true; order.push(i); }
      });
    }
    var out = [];
    order.forEach(function (i) {
      if (out.length >= max) return;
      var chip = chipOf(replies[i]);
      if (!askedChip(chip)) out.push(chip);
    });
    return out;
  }

  function missAnswer() {
    return {
      answer: DEMO_MISS.en,
      answer_ja: DEMO_MISS.ja,
      answer_zh: DEMO_MISS.zh,
      answer_ko: DEMO_MISS.ko,
      next_questions: [],
      grounding: 'ai',
      scene_note: '',
      source: 'demo',
      demo_miss: true,
    };
  }

  /* facilityId: 表示中のパックの施設。施設ごとの回答（byFacility）があればそちらを返す。 */
  function demoAnswer(question, depth, sampleId, facilityId) {
    var id = subjectFor(question, sampleId);
    var row = id && SAMPLE_SUBJECTS[id];
    var reply = row && findReply(row, question);
    if (!reply) return missAnswer();
    var chips = [];
    (reply.next || []).forEach(function (index) {
      if (row.replies[index]) chips.push(chipOf(row.replies[index]));
    });
    var own = (facilityId && reply.byFacility && reply.byFacility[facilityId]) || null;
    var a = own || reply.a;
    var out = {
      answer: a.en,
      answer_ja: a.ja,
      answer_zh: a.zh,
      answer_ko: a.ko,
      next_questions: chips,
      grounding: 'ai',
      scene_note: id,
      source: 'demo',
    };
    // 店ごとの回答（byFacility）か、その施設の hook の行なら、パックの本文から書いた回答（出典「登録情報」の対象）
    if (own) out.from_pack = 'facility';
    else if (isPackHookReply(id, row, reply, facilityId)) out.from_pack = 'hook';
    return out;
  }

  function thinkingConfigFor(model) {
    if (String(model).indexOf('2.5') !== -1) return { thinkingBudget: 0 };
    return { thinkingLevel: 'minimal' };
  }

  async function callDirect(key, parts) {
    var deadline = Date.now() + OVERALL_DEADLINE_MS;
    var lastError = null;
    for (var i = 0; i < MODEL_CANDIDATES.length; i++) {
      var remain = deadline - Date.now();
      if (remain <= 0) break;
      var model = MODEL_CANDIDATES[i];
      var timeoutMs = Math.min(MODEL_TIMEOUTS_MS[i], remain);
      var ctrl = new AbortController();
      var timer = setTimeout(function () { ctrl.abort(); }, timeoutMs);
      try {
        var res = await fetch(API_BASE + '/' + model + ':generateContent?key=' + encodeURIComponent(key), {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            contents: [{ role: 'user', parts: parts }],
            generationConfig: {
              responseMimeType: 'application/json',
              maxOutputTokens: MAX_OUT,
              thinkingConfig: thinkingConfigFor(model),
            },
          }),
          signal: ctrl.signal,
        });
        if (!res.ok) {
          var err = new Error('Gemini API error: ' + res.status);
          err.status = res.status;
          throw err;
        }
        var data = await res.json();
        var raw = data && data.candidates && data.candidates[0] && data.candidates[0].content && data.candidates[0].content.parts && data.candidates[0].content.parts[0] && data.candidates[0].content.parts[0].text || '';
        var parsed = JSON.parse(raw);
        parsed.source = 'gemini (' + model + ')';
        return parsed;
      } catch (err) {
        lastError = err;
        if (err && err.name === 'AbortError') {
          var timeout = new Error('Gemini timeout: ' + model);
          timeout.timeout = true;
          lastError = timeout;
          continue;
        }
        if (err && err.timeout) continue;
        if (!(err && [400, 404, 429, 503].indexOf(err.status) !== -1)) throw err;
      } finally {
        clearTimeout(timer);
      }
    }
    throw lastError || (function () { var e = new Error('ask timeout'); e.timeout = true; return e; })();
  }

  async function askAboutScene(opts) {
    opts = opts || {};
    var depth = Math.max(1, Number(opts.depth) || 1);
    if (depth > 3) {
      var deep = new Error('DEPTH_CAP');
      deep.code = 'DEPTH_CAP';
      throw deep;
    }
    var built = buildAskParts(opts);
    if (opts.demo) {
      var sample = demoAnswer(opts.question || '', depth, opts.sampleId, opts.facilityId);
      // 出典の「登録情報」は、パックの本文から書いた回答（byFacility・施設の hook の行）にだけ付ける。質問文の文字にはよらない。
      // その回答はどれもパックの本文だけで書いてある（外部の一般知識を足していない）ので 'registered'（「登録情報」だけ）。
      // 定型文（demo_miss）は登録情報を使っていないので、出典を「登録情報」にしない
      if (built.hadRegistered && !sample.demo_miss && sample.from_pack && sample.grounding === 'ai') sample.grounding = 'registered';
      return normalizeAskResult(sample, { hadRegistered: built.hadRegistered, source: 'demo', objectName: opts.objectName, lang: opts.lang });
    }
    var transport = global.CultureLensTransport;
    if (transport && transport.mode() === 'proxy') {
      var data = await transport.postProxy('ask', { facilityId: opts.facilityId, depth: depth }, [{ role: 'user', parts: built.parts }]);
      var parsedProxy = transport.parseGemini(data);
      return normalizeAskResult(parsedProxy, { hadRegistered: built.hadRegistered, source: parsedProxy.source || 'gemini (proxy)', objectName: opts.objectName, lang: opts.lang });
    }
    var key = getApiKey();
    if (!key) {
      var missing = new Error('APIキー未設定のため、AI生成は利用できません');
      missing.code = 'API_KEY_REQUIRED';
      throw missing;
    }
    var parsed = await callDirect(key, built.parts);
    return normalizeAskResult(parsed, { hadRegistered: built.hadRegistered, source: parsed.source, objectName: opts.objectName, lang: opts.lang });
  }

  var api = {
    LONG_EDGE: LONG_EDGE,
    OVERALL_DEADLINE_MS: OVERALL_DEADLINE_MS,
    MAX_OUT: MAX_OUT,
    answerLang: answerLang,
    downscaleDimensions: downscaleDimensions,
    buildRegisteredText: buildRegisteredText,
    buildAskParts: buildAskParts,
    normalizeAskResult: normalizeAskResult,
    isVisitorDirected: isVisitorDirected,
    chipIsVisitorDirected: chipIsVisitorDirected,
    guardHooks: guardHooks,
    safeObjectChips: safeObjectChips,
    guardQuestion: guardQuestion,
    demoAnswer: demoAnswer,
    chipsForDepth: chipsForDepth,
    subjectFor: subjectFor,
    demoEntryChips: demoEntryChips,
    demoTagEntry: demoTagEntry,
    demoTagCount: demoTagCount,
    demoUnaskedChips: demoUnaskedChips,
    sampleHooks: sampleHooks,
    shiftLabelOffButton: shiftLabelOffButton,
    SAMPLE_IDS: SAMPLE_IDS.slice(),
    PACK_SUBJECT_IDS: PACK_SUBJECT_IDS.slice(),
    askAboutScene: askAboutScene,
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  global.CultureLensAskEngine = api;
})(typeof window !== 'undefined' ? window : globalThis);
