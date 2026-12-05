/**
 * 「見たものを聞く」の文言。回答とチップの初回言語は en / ja。
 * 画面の言語切替（en/zh/ko/ja）はそのまま。zh/ko のときは英語へ倒す。
 * 上限の3文は JOE の決定どおり。来訪者を責めない。回数は出さない。
 */
(function (global) {
  'use strict';

  var STR = {
    ask_scene: { ja: '見たものを聞く', en: 'Ask about this' },
    ask_tag: { ja: 'このタグについて聞く', en: 'Ask about this tag' },
    ask_hook: { ja: 'この問いを深掘りする', en: 'Go deeper on this question' },
    sheet_title: { ja: '見たものを聞く', en: 'Ask about this' },
    close: { ja: '閉じる', en: 'Close' },
    retake: { ja: '撮り直す', en: 'Retake' },
    target_kicker: { ja: '質問の対象', en: 'Asking about' },
    target_live: { ja: 'いまのカメラ映像', en: 'The live camera' },
    target_photo: { ja: '撮った写真', en: 'The photo you picked' },
    target_spot: { ja: '登録スポット', en: 'This registered spot' },
    target_none: { ja: 'まだ映像がありません', en: 'No picture yet' },
    from_hook: { ja: '好奇心フックから深掘り', en: 'From the curiosity hook' },
    from_tag: { ja: 'このタグから', en: 'From this tag' },
    from_scene: { ja: '見ているものから', en: 'From what you see' },
    previous: { ja: '前の質問：', en: 'Previous: ' },
    depth: { ja: '深掘り {n}段目', en: 'Deeper dive, level {n}' },
    depth_end: {
      ja: 'この話題はここまで深掘りできます。別のことからまた聞けます。',
      en: "This thread can't go any deeper. You can start again with something else.",
    },
    answer_label: { ja: 'AIによる回答', en: 'Answer from AI' },
    chips_label: { ja: '次に聞きたくなる質問', en: 'You might ask next' },
    source_registered: { ja: '登録情報', en: 'Registered info' },
    source_ai: { ja: 'AI', en: 'AI' },
    example: { ja: '例示データ', en: 'Example' },
    empty_title: { ja: 'まだ質問はありません', en: 'No questions yet' },
    empty_body: {
      ja: 'カメラの映像の中のことについて、音声か文字で質問できます。',
      en: 'Ask about what is on camera, by voice or by typing.',
    },
    suggest_what: { ja: 'これは何ですか？', en: 'What is this?' },
    suggest_use: { ja: 'これは何に使うものですか？', en: 'What is this used for?' },
    placeholder: { ja: '続けて聞く…', en: 'Ask a follow-up…' },
    placeholder_first: { ja: '質問を書く…', en: 'Type a question…' },
    send: { ja: '質問を送る', en: 'Send question' },
    mic: { ja: '音声で質問する', en: 'Ask by voice' },
    mic_unsupported: {
      ja: 'このブラウザでは音声入力を使えないので、文字で質問できます。',
      en: "This browser can't take voice questions, so you can type instead.",
    },
    mic_error: {
      ja: '音声を取り込めませんでした。文字で質問できます。',
      en: "The voice didn't come through. You can type the question instead.",
    },
    notice_direct: {
      ja: '質問した瞬間の画像と質問文をAI（Gemini）に送ります。画像は端末に保存しません。',
      en: 'The image and question from the moment you ask are sent to the AI (Gemini). The image is not saved on this device.',
    },
    notice_proxy: {
      ja: '質問した瞬間の画像と質問文を、保存せず中継してAI（Gemini）に送ります。画像は端末にも中継先にも保存しません。',
      en: 'The image and question from the moment you ask are relayed to the AI (Gemini) and not stored. The image is not saved on this device or by the relay.',
    },
    loading: { ja: '回答を書いています…', en: 'Writing an answer…' },
    retry: { ja: 'もう一度聞く', en: 'Ask again' },
    edit: { ja: '質問を直す', en: 'Edit question' },
    staff_button: { ja: 'スタッフに聞く', en: 'Ask a staff member' },
    staff_ja: { ja: 'これについて教えてください', en: 'これについて教えてください' },
    staff_en: { ja: 'Could you tell me about this?', en: 'Could you tell me about this?' },
    lang_fallback: {
      ja: '質問の回答は、いま英語と日本語に対応しています。この回答は英語で表示します。',
      en: 'Answers are available in English and Japanese for now. This answer is shown in English.',
    },
    not_ready: {
      ja: '質問の送信先がまだ準備できていません。しばらくしてからもう一度お試しください。',
      en: "Asking isn't available just yet. Please try again in a little while.",
      zh: '提问的发送目的地还没准备好。请稍后再试。',
      ko: '질문 전송 준비가 아직 되지 않았습니다. 잠시 후 다시 시도해 주세요.',
    },
    status_translating: {
      ja: '拡張翻訳中…',
      en: 'Extended translation…',
      zh: '正在扩展翻译…',
      ko: '확장 번역 중…',
    },
    status_shown: {
      ja: '拡張翻訳を表示中',
      en: 'Showing the extended translation',
      zh: '正在显示扩展翻译',
      ko: '확장 번역을 표시 중',
    },
    remains: {
      ja: '質問はそのまま残っています。',
      en: 'Your question is still here.',
    },
    key_required_title: { ja: 'AI生成にはAPIキーが必要です', en: 'AI questions need an API key' },
    key_required_text: {
      ja: '質問は追加機能です。Gemini APIキーは右上の「設定」から登録できます。',
      en: 'Asking is an add-on. You can add a Gemini API key from Settings, at the top right.',
    },
    try_demo: { ja: 'デモで試す', en: 'Try the demo' },
    hide_target: { ja: '対象をしまう', en: 'Hide the picture' },
    show_target: { ja: '対象を表示', en: 'Show the picture' },
    report_answer: { ja: 'この回答を報告', en: 'Report this answer' },
    report_privacy: {
      ja: 'この報告では、質問文と回答文、出典（登録情報／AI）、段数、言語、呼び出し方だけを送ります。画像は送りません。送った文章は確認のため、誤り報告の受け口に残します。',
      en: 'This report sends only the question, the answer, the source label (registered info / AI), the depth, the language, and how the answer was requested. The image is not sent. That text is kept at the report endpoint so it can be reviewed.',
    },
    retake_hint: {
      ja: 'カメラを起動するか、写真を選ぶと、質問の対象を撮り直せます。',
      en: 'Start the camera or pick a photo to retake what you are asking about.',
    },
  };

  var LIMIT = {
    shop: {
      ja: '本日はこのお店のAI質問サービスが混み合っているため、ご利用いただけません。翻訳はこのまま表示されます。',
      en: "AI questions are busy at this venue today, so they're unavailable right now. Your translation stays on screen.",
      zh: '今天本店的 AI 提问服务较为繁忙，暂时无法使用。翻译内容仍会显示。',
      ko: '오늘은 이 가게의 AI 질문 서비스가 혼잡하여 이용할 수 없습니다. 번역은 그대로 표시됩니다.',
    },
    session: {
      ja: 'たくさんのご質問ありがとうございます。しばらくしてからもう一度お試しください。',
      en: 'Thanks for all your questions! Please try again in a little while.',
      zh: '感谢你的许多提问。请稍后再试。',
      ko: '많은 질문 감사합니다. 잠시 후 다시 시도해 주세요.',
    },
    ip: {
      ja: '少し待ってからもう一度お試しください。',
      en: 'Please wait a moment and try again.',
      zh: '请稍等片刻后再试。',
      ko: '잠시 후 다시 시도해 주세요.',
    },
    ip_daily: {
      ja: 'この接続の本日の利用回数に達しました。明日またお試しください。',
      en: "Today's limit for this connection has been reached. Please try again tomorrow.",
      zh: '今天这条连接的使用次数已用完。请明天再试。',
      ko: '오늘 이 연결의 이용 횟수에 도달했습니다. 내일 다시 시도해 주세요.',
    },
    global: {
      ja: '本日のAIサービスの全体の上限に達しました。このお店だけの混雑ではありません。表示中の翻訳はそのまま残ります。',
      en: "Today's overall AI limit has been reached. This is not just this venue being busy. Any translation already on screen stays there.",
      zh: '今天的 AI 服务已达到整体上限。这不是本店单独繁忙。已经显示的翻译会保留。',
      ko: '오늘 AI 서비스의 전체 한도에 도달했습니다. 이 가게만의 혼잡이 아닙니다. 표시 중인 번역은 그대로 남습니다.',
    },
    demo: {
      ja: '本日のデモ用AIの上限に達しました。店舗向けの枠とは別です。しばらくしてからもう一度お試しください。',
      en: "Today's demo AI limit has been reached. This is separate from a venue's own limit. Please try again later.",
      zh: '今天的演示用 AI 已达上限。这与店铺自己的额度是分开的。请稍后再试。',
      ko: '오늘 데모용 AI 한도에 도달했습니다. 가게 자체의 한도와는 별개입니다. 잠시 후 다시 시도해 주세요.',
    },
  };

  function spoken(lang) {
    return lang === 'ja' || lang === 'zh' || lang === 'ko' ? lang : 'en';
  }

  function uiLang(lang) {
    return lang === 'ja' ? 'ja' : 'en';
  }

  function t(lang, key) {
    var row = STR[key];
    if (!row) return key;
    var l = uiLang(lang);
    return row[l] != null ? row[l] : row.en;
  }

  function fill(lang, key, vars) {
    var s = t(lang, key);
    if (!vars) return s;
    Object.keys(vars).forEach(function (k) { s = s.replace('{' + k + '}', String(vars[k])); });
    return s;
  }

  /** 画面の4言語で引く。その言語の文が無いキーは英語に倒す。 */
  function line(lang, key) {
    var row = STR[key];
    if (!row) return key;
    var l = spoken(lang);
    return row[l] != null ? row[l] : row.en;
  }

  /** プロキシの上限コードを、来訪者向けの文言に変える。該当しなければ null。 */
  function limitMessage(code, lang) {
    var key = code === 'SHOP_DAILY_CAP' ? 'shop'
      : code === 'GLOBAL_DAILY_CAP' ? 'global'
      : code === 'DEMO_DAILY_CAP' ? 'demo'
      : code === 'SESSION_CAP' ? 'session'
      : code === 'IP_RATE_LIMIT' ? 'ip'
      : code === 'IP_DAILY_CAP' ? 'ip_daily'
      : null;
    if (!key) return null;
    var l = spoken(lang);
    return { code: code, key: key, text: LIMIT[key][l] || LIMIT[key].en, staff: key === 'shop' };
  }

  var api = { t: t, fill: fill, line: line, limitMessage: limitMessage, uiLang: uiLang, LIMIT: LIMIT, STR: STR };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  global.CultureLensAskCopy = api;
})(typeof window !== 'undefined' ? window : globalThis);
