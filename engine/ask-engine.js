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
    '- 文化同士や東西の広い比較をしない。「西洋の秋の装飾がイベントに偏りがちなのに対し、日本のディスプレイは」のような対比は書かない。日本での習慣はそれだけで述べ、「一般的に」「〜とされる」と留める。',
    '- 次の質問は、来訪者が見ている物について来訪者の側から聞く形にする。来訪者自身の国や地域は聞かない。「あなたの地域では」「in your region」「在你的国家」「당신의 지역에서는」のように相手の地元へ問い返さない。',
    '- 次の質問は、見ている対象そのものについて、それが何か／どう作られ・使われるか／なぜその形・見た目か、のいずれかを具体的に尋ねる。来訪者への問い返し、来訪者の国・地域・文化の話、地域・国・文化をひとまとめにした比較の問い（「西洋では」「海外では」「in the West」「在西方」「서양에서는」など）は出さない。日本語・英語・中国語・韓国語のどれでも同じ。',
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
     プロンプトで禁じても出てしまったものを、表示の前に落とす（または安全な問いに置き換える）。
     (a) 来訪者への呼びかけ語と、地域・国の語の両方を含む
     (b) 地域・国・文化をひとまとめにした比較の語を含む
     のどちらかなら来訪者向け・地域まとめとみなす。 */
  var ADDRESS_PATTERNS = [
    /あなた|貴方|お客様|お客さん|君/,
    /\b(?:you|your|yours)\b/i,
    /你|您/,
    /당신|여러분|(?:^|[^가-힣])너(?:희(?:들)?)?(?:의|는|가|도|를|네|에게)?(?![가-힣])/,
  ];
  var PLACE_PATTERNS = [
    /地域|地元|土地|国|故郷|ふるさと|街|町|地方|お住まい/,
    /\b(?:regions?|country|countries|hometown|home town|areas?|neighbou?rhoods?|where you live|back home|your home)\b/i,
    /地区|家乡|国家|地方|当地|你们那里/,
    /지역|고장|나라|국가|고향|동네/,
  ];
  var LUMP_PATTERNS = [
    /西洋|東洋|欧米|西欧|海外では|外国では|アジアでは/,
    /\bthe West\b|\bWestern\b|\bEastern\b|\bEast and West\b|\babroad\b|\bother countries\b|\bAsian\b/i,
    /西方|东方|欧美|国外|外国/,
    /서양|동양|서구|해외|외국/,
  ];

  function anyMatch(list, text) {
    for (var i = 0; i < list.length; i++) if (list[i].test(text)) return true;
    return false;
  }

  function isVisitorDirected(text) {
    var s = String(text || '');
    if (!s.trim()) return false;
    if (anyMatch(ADDRESS_PATTERNS, s) && anyMatch(PLACE_PATTERNS, s)) return true;
    return anyMatch(LUMP_PATTERNS, s);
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
  function guardQuestion(text, objectName, lang) {
    if (!isVisitorDirected(text)) return text;
    return safeObjectChips(objectName)[0][chipKey(lang)];
  }

  function chipIsVisitorDirected(chip) {
    return isVisitorDirected(chip.q) || isVisitorDirected(chip.q_ja) || isVisitorDirected(chip.q_zh) || isVisitorDirected(chip.q_ko);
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
      if (chipIsVisitorDirected(chip)) { dropped++; return; }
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
  function packSubject(hooks, rows) {
    var replies = rows.map(function (row) {
      return {
        q: LQ(row[0], row[1], row[2], row[3]),
        a: LQ(row[4], row[5], row[6], row[7]),
        next: row[8] || [],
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
    bear: packSubject(LQ(
      'この木彫りの熊は、いつ頃、どこで作られ始めたのですか？',
      'When and where did carved bears like this one begin to be made?',
      '这只木雕熊，大约是什么时候、在哪里开始做的？',
      '이 나무 곰은 언제쯤, 어디에서 만들기 시작했나요?'
    ), [
      ['この木彫りの熊は、いつ頃、どこで作られ始めたのですか？', 'When and where did carved bears like this one begin to be made?', '这只木雕熊，大约是什么时候、在哪里开始做的？', '이 나무 곰은 언제쯤, 어디에서 만들기 시작했나요?',
        '木彫り熊の土産は、1920年代の北海道・八雲町が始まりの一つとされます。「始まりの一つ」なので、八雲だけが始まりだとは言い切れません。',
        'Carved-bear souvenirs are said to have one of their starting points in the town of Yakumo, Hokkaido, in the 1920s. Since Yakumo is called one of the starting points, it cannot be said to be the only one.',
        '木雕熊伴手礼，一般认为1920年代的北海道八云町是起源地之一。既然说是“之一”，就不能断定只有八云是起源。',
        '나무 곰 기념품은 1920년대 홋카이도의 야쿠모 마을이 시작된 곳 가운데 하나로 알려져 있습니다. ‘가운데 하나’이므로, 야쿠모만이 시작이었다고는 단정하기 어렵습니다.', [1, 2]],
      ['八雲の木彫り熊は、だれが彫ったのですか？', 'Who is said to have carved the Yakumo bear?', '据说是谁雕了八云的木雕熊？', '야쿠모의 나무 곰은 누가 깎았다고 하나요?',
        '彫った人は、八雲の農家の人たちだった、とされます。名前の残る特定の一人、という例ではありません。',
        'The carvers are said to have been farming households in Yakumo. This example is not one named person.',
        '据说雕刻的是八云的农家，而不是留下名字的某一个人。',
        '깎은 사람은 야쿠모의 농가 사람들이었다고 합니다. 이름이 남은 한 사람의 예는 아닙니다.', [3, 4]],
      ['この熊は、なぜ土産として出回ったのですか？', 'Why is this bear thought to have circulated as a souvenir?', '这种熊为什么被看成伴手礼？', '이 곰은 왜 기념품으로 퍼졌다고 하나요?',
        '手のひらに乗る大きさなので、旅の記念に持ち帰りやすかった、と考えられています。',
        'It is thought to have traveled well as a keepsake because it fits in the hand.',
        '一般认为，因为它能放在手心，所以容易当作旅途纪念带走。',
        '손바닥에 올라가는 크기라, 여행의 기념으로 가져가기 쉬웠다고 여겨집니다.', [5, 6]],
      ['鮭をくわえた形は、いつ頃から見られるのですか？', 'When is the salmon-in-the-mouth pose thought to have appeared?', '衔着鲑鱼的样子，一般认为是什么时候出现的？', '연어를 문 모습은 언제부터 보인다고 하나요?',
        '鮭をくわえた形が土産の定番になったのは、戦後のこととされます。それより前から同じ形だった、とは言い切れません。',
        'The salmon-in-the-mouth pose is thought to have become the standard souvenir after the war. It is not certain that the same pose is older.',
        '一般认为，衔着鲑鱼的样子成为伴手礼的经典是在战后。不能断定更早以前就是这个样子。',
        '연어를 문 모습이 기념품의 대표적인 형태가 된 것은 전후라고 합니다. 그보다 전부터 같은 모습이었다고는 단정하기 어렵습니다.', []],
      ['使われる木は、どんな木だとされますか？', 'What wood is it said to be carved from?', '据说用的是什么木头？', '어떤 나무로 깎는다고 하나요?',
        '柔らかい木を刻んだ、とされることが多いです。樹種までこの例示では決めません。',
        'It is often said to be a soft wood. This example does not name the species.',
        '多说是用较软的木头刻的。这个示例不确定树种。',
        '무른 나무로 새겼다고 하는 경우가 많습니다. 이 예시에서는 나무 종류까지 정하지 않습니다.', []],
      ['鮭は、熊の食べ物として置かれたのですか？', 'Is the salmon there as the bear’s food?', '鲑鱼是当作熊的食物放上去的吗？', '연어는 곰의 먹이로 넣은 것인가요?',
        '鮭は、北海道の熊だと一目で分かる印として添えられた、と説明されることが多いです。',
        'The salmon is often explained as the mark that lets you read the carving as a Hokkaido bear at a glance.',
        '鲑鱼多被解释成一个记号，让人一眼看出这是北海道的熊。',
        '연어는 한눈에 홋카이도의 곰으로 읽히게 하는 표시로 붙였다고 설명되는 경우가 많습니다.', []],
      ['小さい熊は、棚にどう置くのですか？', 'How is a small bear usually set on a shelf?', '小熊通常怎么摆在架子上？', '작은 곰은 선반에 어떻게 두나요?',
        '正面をこちらに向け、鮭が見える向きに置く、とされる置き方です。決まった礼法がある例ではありません。',
        'One way it is set is facing you, so the salmon can be seen. This example is not a fixed ceremony.',
        '一种摆法是正面朝向自己，让人看见鲑鱼。这不是固定的礼仪。',
        '정면을 이쪽에 두고 연어가 보이게 놓는 방식이 알려져 있습니다. 정해진 예법의 예는 아닙니다.', []],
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
        '这一小碟据说叫“お通し”（otōshi），是居酒屋在客人坐下后、点单前先上的一碟。有的店据说把它当作坐下的信号。',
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
        'タレは砂糖と醤油で甘辛くする、と説明されることが多いです。店によって濃さは違います。',
        'The sauce is often explained as sweet and savory from sugar and soy. The strength differs by shop.',
        '酱汁多被解释为用糖和酱油做成甜咸味。浓淡每个店不一样。',
        '소스는 설탕과 간장으로 달콤짭짤하게 한다고 설명되는 경우가 많습니다. 진하기는 가게마다 다릅니다.', [3, 4]],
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
        '店でかけて出す形と、自分でかける形の両方がある、とされます。',
        'It is said that some shops pour it before serving, and some let you pour it yourself.',
        '有的店上桌前浇好，也有的让你自己浇。两种都被说到。',
        '가게에서 끼얹어 내는 형태와, 스스로 끼얹는 형태가 둘 다 있다고 합니다.', []],
      ['天丼は、いつ頃の食べ物だとされますか？', 'When is tendon said to date from?', '天丼一般被认为是什么时候的食物？', '덴돈은 언제쯤의 음식이라고 하나요?',
        '江戸の町で手早く食べる形として広まった、と説明されます。正確な一年をこの例示では決めません。',
        'It is explained as having spread as a quick meal in the city of Edo. This example does not fix one year.',
        '它被解释为在江户城里作为一种吃得快的形式传开。这个示例不确定具体的年份。',
        '에도의 거리에서 빨리 먹는 형태로 퍼졌다고 설명됩니다. 이 예시에서는 정확한 한 해를 정하지 않습니다.', []],
      ['海老は、何尾のることが多いですか？', 'How many shrimp are often on it?', '上面通常有几只虾？', '새우는 몇 마리가 자주 올라가나요?',
        '海老が二尾のることが多い、とされる店があります。数は店の決めごとです。',
        'Some shops are said to put two shrimp on it. The number is the shop’s own choice.',
        '有的店说上面常常两只虾。数量是店里自己定的。',
        '새우가 두 마리 올라가는 경우가 많다고 하는 가게가 있습니다. 수는 가게가 정한 것입니다.', []],
    ]),
  };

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

  function demoAnswer(question, depth, sampleId) {
    var id = subjectFor(question, sampleId);
    var row = id && SAMPLE_SUBJECTS[id];
    var reply = row && findReply(row, question);
    if (!reply) return missAnswer();
    var chips = [];
    (reply.next || []).forEach(function (index) {
      if (row.replies[index]) chips.push(chipOf(row.replies[index]));
    });
    return {
      answer: reply.a.en,
      answer_ja: reply.a.ja,
      answer_zh: reply.a.zh,
      answer_ko: reply.a.ko,
      next_questions: chips,
      grounding: 'ai',
      scene_note: id,
      source: 'demo',
    };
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
      var sample = demoAnswer(opts.question || '', depth, opts.sampleId);
      if (built.hadRegistered && sample.grounding === 'ai' && /天丼|tendon|丼/.test(opts.question || '')) sample.grounding = 'both';
      return normalizeAskResult(sample, { hadRegistered: built.hadRegistered, source: 'demo', objectName: opts.objectName });
    }
    var transport = global.CultureLensTransport;
    if (transport && transport.mode() === 'proxy') {
      var data = await transport.postProxy('ask', { facilityId: opts.facilityId, depth: depth }, [{ role: 'user', parts: built.parts }]);
      var parsedProxy = transport.parseGemini(data);
      return normalizeAskResult(parsedProxy, { hadRegistered: built.hadRegistered, source: parsedProxy.source || 'gemini (proxy)', objectName: opts.objectName });
    }
    var key = getApiKey();
    if (!key) {
      var missing = new Error('APIキー未設定のため、AI生成は利用できません');
      missing.code = 'API_KEY_REQUIRED';
      throw missing;
    }
    var parsed = await callDirect(key, built.parts);
    return normalizeAskResult(parsed, { hadRegistered: built.hadRegistered, source: parsed.source, objectName: opts.objectName });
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
    safeObjectChips: safeObjectChips,
    guardQuestion: guardQuestion,
    demoAnswer: demoAnswer,
    chipsForDepth: chipsForDepth,
    subjectFor: subjectFor,
    sampleHooks: sampleHooks,
    shiftLabelOffButton: shiftLabelOffButton,
    SAMPLE_IDS: Object.keys(SAMPLE_SUBJECTS).filter(function (id) { return id !== 'tendon'; }),
    askAboutScene: askAboutScene,
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  global.CultureLensAskEngine = api;
})(typeof window !== 'undefined' ? window : globalThis);
