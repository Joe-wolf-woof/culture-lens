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
    '1. answer: 英語の答え（3文以内）。',
    '2. answer_ja: 自然な日本語の答え（3文以内）。',
    '3. next_questions: 次に聞きたくなりそうな短い質問を2〜3個。各要素は {"q":"英語","q_ja":"日本語"}。いまの答えと繋がっていること。',
    '4. grounding: "registered"（登録情報だけで足りた）/ "ai"（登録情報を使っていない、または登録情報が無い）/ "both"（登録情報を優先し、一般知識や画像で補った）。',
    '5. scene_note: 画像に写っているものの短い説明（1〜2文）。深掘りで画像を再送しないときの文脈にする。画像が無いときは空文字。',
    '',
    '【事実の扱い】',
    '- 登録情報があるときは、それを答えの根拠として最優先する。価格・アレルゲン・営業情報は登録情報に書かれている値だけを使い、推測しない。',
    '- 登録情報に無いことは、一般知識や画像からの補足として分けて書く。そのときは grounding を "both" か "ai" にする。',
    '- 画像に写っていないこと、質問や文脈に無いことを事実として断定しない。物の個人的な来歴は創作しない。',
    '- 一般知識で答えるときは「一般的には」と分かる言い方にする。',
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

  function pushChip(chips, q, qJa) {
    if (chips.length >= 3) return;
    var en = (q || '').trim();
    var ja = (qJa || '').trim();
    if (!en && !ja) return;
    chips.push({ q: en || ja, q_ja: ja || en });
  }

  function normalizeAskResult(raw, meta) {
    raw = raw || {};
    meta = meta || {};
    var chips = [];
    var list = Array.isArray(raw.next_questions) ? raw.next_questions : [];
    list.forEach(function (item) {
      if (typeof item === 'string') pushChip(chips, item, item);
      else if (item) pushChip(chips, item.q || item.en || '', item.q_ja || item.ja || '');
    });
    if (!chips.length && (raw.next_question || raw.next_question_ja)) {
      pushChip(chips, raw.next_question || '', raw.next_question_ja || '');
    }
    var grounding = raw.grounding === 'registered' || raw.grounding === 'both' || raw.grounding === 'ai' ? raw.grounding : '';
    if (!meta.hadRegistered) grounding = 'ai';
    else if (!grounding) grounding = 'both';
    return {
      answer: String(raw.answer || ''),
      answer_ja: String(raw.answer_ja || ''),
      chips: chips,
      grounding: grounding,
      scene_note: String(raw.scene_note || '').slice(0, 400),
      source: meta.source || raw.source || 'gemini',
    };
  }

  /* 見本の話題。PR #4 の pickDemoSample と同じ id と、各見本の好奇心フック。
     質問文の部分一致（「勘違い」の「違」など）では話題を決めない。 */
  var SAMPLE_SUBJECTS = {
    bear: {
      hooks: {
        ja: 'あなたの土地の土産で、実際より古いものだと勘違いされがちなものは何ですか？',
        en: 'Which souvenir from your home is mistaken for something older than it is?',
      },
      answer: 'This example is about the Yakumo souvenir bear. It was carved as a winter side job and sold to travelers. It is not, by itself, an Ainu rite.',
      answer_ja: 'これは八雲の木彫り熊の例示です。冬の副業として彫られ、旅人に売られた土産で、それだけでアイヌの儀式というわけではありません。',
      chips: [
        { q: 'Who carved the Yakumo souvenir bear?', q_ja: '八雲の木彫り熊は、だれが彫ったのですか？' },
        { q: 'Why is this bear sold as a souvenir?', q_ja: 'この熊は、なぜ土産として売られたのですか？' },
        { q: 'How is the Yakumo bear different from Ainu carving?', q_ja: '八雲の熊と、アイヌの木彫りは、どう違うのですか？' },
        { q: 'What is the salmon doing in the bear’s mouth?', q_ja: '熊がくわえている鮭には、どんな意味がありますか？' },
      ],
    },
    tea: {
      hooks: {
        ja: 'お客様のために用意するもので、手間が見えないようにしているものは何ですか？',
        en: 'What do you prepare for a guest so that the effort stays almost invisible?',
      },
      answer: 'This example is about matcha and the tea ceremony. The tea is whisked, not steeped, and the quiet preparation is the hospitality.',
      answer_ja: 'これは抹茶と茶道の例示です。お茶は浸さず茶筅で点て、静かな仕込みそのものがもてなしになります。',
      chips: [
        { q: 'Why turn the tea bowl before you drink?', q_ja: '茶碗は、なぜ飲む前に回すのですか？' },
        { q: 'What is the bamboo whisk for?', q_ja: '茶筅は、何をするためのものですか？' },
        { q: 'Why should the host’s work stay invisible?', q_ja: 'もてなす側の手間は、なぜ見えない方がよいのですか？' },
        { q: 'Is the tea meant to be bitter?', q_ja: 'このお茶は、苦いのが普通ですか？' },
      ],
    },
    sushi: {
      hooks: {
        ja: '家で手づかみにする食べものは、何ですか？',
        en: 'When you eat with your hands at home, which food is it?',
      },
      answer: 'This example is about sushi. Vinegared rice is the dish, and the fish on top should stay cool while the rice is just warm.',
      answer_ja: 'これは寿司の例示です。主は酢飯で、上の魚は冷たく、ご飯は人肌が目安です。',
      chips: [
        { q: 'Why is the rice the main part of sushi?', q_ja: '寿司では、なぜご飯が主なのですか？' },
        { q: 'Where should the soy sauce go?', q_ja: '醤油は、寿司のどこにつけるのですか？' },
        { q: 'Why is there wasabi between the rice and the fish?', q_ja: 'ご飯と魚の間のわさびは、何のためですか？' },
        { q: 'Should sushi be eaten by hand?', q_ja: '寿司は、手で食べてよいのですか？' },
      ],
    },
    shrine: {
      hooks: {
        ja: '入る前に、一拍おく場所はどこですか？',
        en: 'Where do you pause for a moment before you go in?',
      },
      answer: 'This example is about a shrine. Under the torii, people walk along the side and leave the center of the path open.',
      answer_ja: 'これは神社の例示です。鳥居の下では端を歩き、参道の真ん中は空けておきます。',
      chips: [
        { q: 'Why leave the middle of the shrine path open?', q_ja: '神社の参道は、なぜ真ん中を空けるのですか？' },
        { q: 'What does passing under the torii mean?', q_ja: '鳥居をくぐることは、何を意味しますか？' },
        { q: 'How short is a shrine visit meant to be?', q_ja: '参拝は、どのくらい短い挨拶なのですか？' },
        { q: 'Where do you stand to offer a coin?', q_ja: '賽銭は、どこで入れるのですか？' },
      ],
    },
    wagashi: {
      hooks: {
        ja: '家にある菓子で、特定の月と結びついているものは何ですか？',
        en: 'Which sweet at home is tied to a particular month?',
      },
      answer: 'This example is about wagashi. The sweet is shaped like the season, so you see the month before you taste it.',
      answer_ja: 'これは和菓子の例示です。形は季節を写し、味の前に今の月が目に入るように作ります。',
      chips: [
        { q: 'Why does the sweet change shape each month?', q_ja: '和菓子の形は、なぜ月ごとに変わるのですか？' },
        { q: 'What is the plate doing for the sweet?', q_ja: '皿は、菓子のために何をしているのですか？' },
        { q: 'Why is wagashi eaten with unsweetened tea?', q_ja: '和菓子は、なぜ甘くしないお茶と食べるのですか？' },
        { q: 'Is the sweet supposed to be very sweet?', q_ja: 'この菓子は、かなり甘いのが普通ですか？' },
      ],
    },
    izakaya: {
      hooks: {
        ja: '何を頼むか決める前に、テーブルへ先に来るものは何ですか？',
        en: 'What is the first thing that arrives at your table before you have chosen?',
      },
      answer: 'This example is about an izakaya. Small dishes are for sharing, and a first plate arrives before you order, as the sign that the seat is yours.',
      answer_ja: 'これは居酒屋の例示です。料理は分けて食べ、頼む前に小さなお皿が出て、席に着いた合図になります。',
      chips: [
        { q: 'Is the first izakaya plate free?', q_ja: '居酒屋の最初の一皿は、無料ですか？' },
        { q: 'Why order several small plates?', q_ja: '居酒屋では、なぜ小さい皿を何枚も頼むのですか？' },
        { q: 'Can you refuse the first plate?', q_ja: '最初に出た皿は、断ってよいのですか？' },
        { q: 'What is the seat charge for?', q_ja: '席料は、何の代金なのですか？' },
      ],
    },
    tendon: {
      hooks: { ja: '', en: '' },
      answer: 'This example is about tendon, tempura set over rice in one bowl with a sweet-savory sauce.',
      answer_ja: 'これは天丼の例示です。天ぷらをご飯にのせ、甘辛いタレをかけた丼ひとつです。',
      chips: [
        { q: 'Why is the tendon sauce sweet and savory?', q_ja: '天丼のタレは、なぜ甘辛いのですか？' },
        { q: 'How is tempura different from tendon?', q_ja: '天ぷらと天丼は、どう違うのですか？' },
        { q: 'Why did tendon become a one-bowl meal?', q_ja: '天丼は、なぜ丼ひとつで食べる形になったのですか？' },
        { q: 'Which vegetables are usually on a tendon?', q_ja: '天丼の上には、どんな野菜が多いですか？' },
      ],
    },
  };

  var DEMO_CHIPS = {
    generic: [
      { q: 'What is the story behind this?', q_ja: 'これには、どんな背景がありますか？' },
      { q: 'How do people usually eat or use this?', q_ja: 'ふつうは、どうやって食べる、または使うのですか？' },
      { q: 'Who usually makes this?', q_ja: 'これは、だれが作ることが多いですか？' },
      { q: 'What should I notice first?', q_ja: '最初に、どこを見るとよいですか？' },
    ],
  };

  function chipsForDepth(bank, depth) {
    var start = (Math.max(1, Number(depth) || 1) - 1) * 2;
    var out = [];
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
    return row ? { ja: row.hooks.ja, en: row.hooks.en } : null;
  }

  function subjectFor(question, sampleId) {
    if (sampleId && SAMPLE_SUBJECTS[sampleId]) return sampleId;
    var q = String(question || '');
    var ids = Object.keys(SAMPLE_SUBJECTS);
    for (var i = 0; i < ids.length; i++) {
      var hooks = SAMPLE_SUBJECTS[ids[i]].hooks;
      if (hooks.ja && q.indexOf(hooks.ja) !== -1) return ids[i];
      if (hooks.en && q.indexOf(hooks.en) !== -1) return ids[i];
    }
    if (/天丼|tendon\b|tempura rice bowl/i.test(q)) return 'tendon';
    return '';
  }

  function demoAnswer(question, depth, sampleId) {
    var q = String(question || '');
    var id = subjectFor(q, sampleId);
    var row = id && SAMPLE_SUBJECTS[id];
    var chips = chipsForDepth(row ? row.chips : DEMO_CHIPS.generic, depth);
    if (row) {
      return {
        answer: row.answer,
        answer_ja: row.answer_ja,
        next_questions: chips,
        grounding: 'ai',
        scene_note: id,
        source: 'demo',
      };
    }
    var short = q.replace(/\s+/g, ' ').slice(0, 80);
    return {
      answer: 'This is example data, not a live answer. A connected AI would answer "' + short + '" from the picture and any registered notes.',
      answer_ja: 'これは例示データで、本番の回答ではありません。AIをつなぐと、「' + short + '」に対して、映像と登録情報をもとに答えます。',
      next_questions: chips,
      grounding: 'ai',
      scene_note: 'example',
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
      return normalizeAskResult(sample, { hadRegistered: built.hadRegistered, source: 'demo' });
    }
    var transport = global.CultureLensTransport;
    if (transport && transport.mode() === 'proxy') {
      var data = await transport.postProxy('ask', { facilityId: opts.facilityId, depth: depth }, [{ role: 'user', parts: built.parts }]);
      var parsedProxy = transport.parseGemini(data);
      return normalizeAskResult(parsedProxy, { hadRegistered: built.hadRegistered, source: parsedProxy.source || 'gemini (proxy)' });
    }
    var key = getApiKey();
    if (!key) {
      var missing = new Error('APIキー未設定のため、AI生成は利用できません');
      missing.code = 'API_KEY_REQUIRED';
      throw missing;
    }
    var parsed = await callDirect(key, built.parts);
    return normalizeAskResult(parsed, { hadRegistered: built.hadRegistered, source: parsed.source });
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
