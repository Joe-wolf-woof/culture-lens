/**
 * 「見たものを聞く」の文言。画面の4言語（en/zh/ko/ja）をそれぞれ持つ。
 * それ以外の言語や、その言語の文が無いキーは英語へ倒す。
 * （AIの回答そのものは、いま en / ja。zh/ko では lang_fallback で英語の回答だと知らせる。デモの用意した回答は4言語）
 * 上限の3文は JOE の決定どおり。来訪者を責めない。回数は出さない。
 */
(function (global) {
  'use strict';

  var STR = {
    ask_scene: { ja: '見たものを聞く', en: 'Ask about this', zh: '询问看到的东西', ko: '본 것에 대해 묻기' },
    ask_hook: { ja: 'この問いを深掘りする', en: 'Go deeper on this question', zh: '深入这个问题', ko: '이 질문을 더 깊이 알아보기' },
    sheet_title: { ja: '見たものを聞く', en: 'Ask about this', zh: '询问看到的东西', ko: '본 것에 대해 묻기' },
    close: { ja: '閉じる', en: 'Close', zh: '关闭', ko: '닫기' },
    retake: { ja: '撮り直す', en: 'Retake', zh: '重新拍摄', ko: '다시 찍기' },
    target_kicker: { ja: '質問の対象', en: 'Asking about', zh: '提问的对象', ko: '질문 대상' },
    target_live: { ja: 'いまのカメラ映像', en: 'The live camera', zh: '当前的相机画面', ko: '지금의 카메라 화면' },
    target_photo: { ja: '撮った写真', en: 'The photo you picked', zh: '拍下的照片', ko: '찍은 사진' },
    target_spot: { ja: '登録スポット', en: 'This registered spot', zh: '登记的地点', ko: '등록된 장소' },
    target_none: { ja: 'まだ映像がありません', en: 'No picture yet', zh: '还没有画面', ko: '아직 화면이 없습니다' },
    from_hook: { ja: '好奇心フックから深掘り', en: 'From the curiosity hook', zh: '从好奇心问题深入', ko: '호기심 질문에서 더 깊이' },
    from_scene: { ja: '見ているものから', en: 'From what you see', zh: '从看到的东西', ko: '보고 있는 것에서' },
    previous: { ja: '前の質問：', en: 'Previous: ', zh: '上一个问题：', ko: '이전 질문: ' },
    depth: { ja: '深掘り {n}段目', en: 'Deeper dive, level {n}', zh: '深入第 {n} 层', ko: '더 깊이 {n}단계' },
    depth_end: {
      ja: 'この話題はここまで深掘りできます。別のことからまた聞けます。',
      en: "This thread can't go any deeper. You can start again with something else.",
      zh: '这个话题可以深入到这里。还可以从别的东西再问。',
      ko: '이 화제는 여기까지 깊이 알아볼 수 있습니다. 다른 것에서 다시 물어볼 수 있습니다.',
    },
    answer_label: { ja: 'AIによる回答', en: 'Answer from AI', zh: '由 AI 回答', ko: 'AI의 답변' },
    chips_label: { ja: '次に聞きたくなる質問', en: 'You might ask next', zh: '接下来想问的问题', ko: '다음에 묻고 싶어지는 질문' },
    source_registered: { ja: '登録情報', en: 'Registered info', zh: '登记信息', ko: '등록 정보' },
    source_ai: { ja: 'AI', en: 'AI', zh: 'AI', ko: 'AI' },
    /* 登録情報を優先し、一般知識で補った回答（grounding: 'both'）。ピルは1つ */
    source_both: { ja: '登録情報＋AI補足', en: 'Registered info + AI supplement', zh: '登记信息＋AI补充', ko: '등록 정보＋AI 보충' },
    example: { ja: '例示データ', en: 'Example', zh: '示例数据', ko: '예시 데이터' },
    empty_title: { ja: 'まだ質問はありません', en: 'No questions yet', zh: '还没有提问', ko: '아직 질문이 없습니다' },
    empty_body: {
      ja: 'カメラの映像の中のことについて、音声か文字で質問できます。',
      en: 'Ask about what is on camera, by voice or by typing.',
      zh: '可以用语音或文字，询问相机画面里的东西。',
      ko: '카메라 화면 속의 것에 대해 음성이나 글자로 질문할 수 있습니다.',
    },
    demo_sample_note: {
      ja: '見本の料理で質問を試せます。',
      en: 'You can try asking questions with the sample dishes.',
      zh: '可以用示例料理来试着提问。',
      ko: '예시 요리로 질문을 체험해 볼 수 있습니다.',
    },
    demo_sample_try: { ja: '見本の料理で試す', en: 'Try with a sample dish', zh: '用示例料理试试', ko: '예시 요리로 해보기' },
    suggest_what: { ja: 'これは何ですか？', en: 'What is this?', zh: '这是什么？', ko: '이것은 무엇인가요?' },
    suggest_use: { ja: 'これは何に使うものですか？', en: 'What is this used for?', zh: '这是用来做什么的？', ko: '이것은 무엇에 쓰는 물건인가요?' },
    placeholder: { ja: '続けて聞く…', en: 'Ask a follow-up…', zh: '继续提问…', ko: '이어서 묻기…' },
    placeholder_first: { ja: '質問を書く…', en: 'Type a question…', zh: '写下问题…', ko: '질문 쓰기…' },
    send: { ja: '質問を送る', en: 'Send question', zh: '发送问题', ko: '질문 보내기' },
    mic: { ja: '音声で質問する', en: 'Ask by voice', zh: '用语音提问', ko: '음성으로 질문하기' },
    mic_unsupported: {
      ja: 'このブラウザでは音声入力を使えないので、文字で質問できます。',
      en: "This browser can't take voice questions, so you can type instead.",
      zh: '这个浏览器不能使用语音输入，可以用文字提问。',
      ko: '이 브라우저에서는 음성 입력을 쓸 수 없어서, 글자로 질문할 수 있습니다.',
    },
    mic_error: {
      ja: '音声を取り込めませんでした。文字で質問できます。',
      en: "The voice didn't come through. You can type the question instead.",
      zh: '没能收到语音。可以用文字提问。',
      ko: '음성을 받지 못했습니다. 글자로 질문할 수 있습니다.',
    },
    notice_direct: {
      ja: '質問した瞬間の画像と質問文をAI（Gemini）に送ります。画像は端末に保存しません。',
      en: 'The image and question from the moment you ask are sent to the AI (Gemini). The image is not saved on this device.',
      zh: '提问那一刻的图像和问题文字会发送给 AI（Gemini）。图像不会保存在设备上。',
      ko: '질문한 순간의 이미지와 질문 글을 AI(Gemini)에 보냅니다. 이미지는 기기에 저장하지 않습니다.',
    },
    notice_proxy: {
      ja: '質問した瞬間の画像と質問文を、保存せず中継してAI（Gemini）に送ります。画像は端末にも中継先にも保存しません。',
      en: 'The image and question from the moment you ask are relayed to the AI (Gemini) and not stored. The image is not saved on this device or by the relay.',
      zh: '提问那一刻的图像和问题文字，不保存，经中转发送给 AI（Gemini）。图像既不保存在设备上，也不保存在中转处。',
      ko: '질문한 순간의 이미지와 질문 글을 저장하지 않고 중계하여 AI(Gemini)에 보냅니다. 이미지는 기기에도 중계하는 곳에도 저장하지 않습니다.',
    },
    loading: { ja: '回答を書いています…', en: 'Writing an answer…', zh: '正在写回答…', ko: '답변을 쓰고 있습니다…' },
    retry: { ja: 'もう一度聞く', en: 'Ask again', zh: '再问一次', ko: '다시 묻기' },
    edit: { ja: '質問を直す', en: 'Edit question', zh: '修改问题', ko: '질문 고치기' },
    staff_button: { ja: 'スタッフに聞く', en: 'Ask a staff member', zh: '询问店员', ko: '직원에게 묻기' },
    /* 店員に見せる行。画面の言語に関係なく、日本語の行と英語の行をそのまま出す。 */
    staff_ja: { ja: 'これについて教えてください', en: 'これについて教えてください', zh: 'これについて教えてください', ko: 'これについて教えてください' },
    staff_en: { ja: 'Could you tell me about this?', en: 'Could you tell me about this?', zh: 'Could you tell me about this?', ko: 'Could you tell me about this?' },
    lang_fallback: {
      ja: '質問の回答は、いま英語と日本語に対応しています。この回答は英語で表示します。',
      en: 'Answers are available in English and Japanese for now. This answer is shown in English.',
      zh: '问题的回答目前支持英语和日语。这个回答用英语显示。',
      ko: '질문의 답변은 지금 영어와 일본어를 지원합니다. 이 답변은 영어로 표시합니다.',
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
      zh: '问题仍然保留着。',
      ko: '질문은 그대로 남아 있습니다.',
    },
    key_required_title: { ja: 'AI生成にはAPIキーが必要です', en: 'AI questions need an API key', zh: 'AI 生成需要 API 密钥', ko: 'AI 생성에는 API 키가 필요합니다' },
    key_required_text: {
      ja: '質問は追加機能です。Gemini APIキーは右上の「設定」から登録できます。',
      en: 'Asking is an add-on. You can add a Gemini API key from Settings, at the top right.',
      zh: '提问是附加功能。Gemini 的 API 密钥可以在右上角的“设置”中登记。',
      ko: '질문은 추가 기능입니다. Gemini API 키는 오른쪽 위의 ‘설정’에서 등록할 수 있습니다.',
    },
    try_demo: { ja: 'デモで試す', en: 'Try the demo', zh: '用演示试试', ko: '데모로 해 보기' },
    hide_target: { ja: '対象をしまう', en: 'Hide the picture', zh: '收起对象', ko: '대상 접기' },
    show_target: { ja: '対象を表示', en: 'Show the picture', zh: '显示对象', ko: '대상 표시' },
    report_answer: { ja: 'この回答を報告', en: 'Report this answer', zh: '报告这个回答', ko: '이 답변 신고하기' },
    report_privacy: {
      ja: 'この報告では、質問文と回答文、出典（登録情報／AI）、段数、言語、呼び出し方だけを送ります。画像は送りません。送った文章は確認のため、誤り報告の受け口に残します。',
      en: 'This report sends only the question, the answer, the source label (registered info / AI), the depth, the language, and how the answer was requested. The image is not sent. That text is kept at the report endpoint so it can be reviewed.',
      zh: '这个报告只发送问题文字、回答文字、出处（登记信息／AI）、层数、语言和调用方式，不发送图像。发送的文字会留在错误报告的接收处，以便确认。',
      ko: '이 신고에서는 질문 글과 답변 글, 출처(등록 정보／AI), 단계, 언어, 호출 방식만 보냅니다. 이미지는 보내지 않습니다. 보낸 글은 확인을 위해 오류 신고 접수처에 남겨 둡니다.',
    },
    retake_hint: {
      ja: 'カメラを起動するか、写真を選ぶと、質問の対象を撮り直せます。',
      en: 'Start the camera or pick a photo to retake what you are asking about.',
      zh: '启动相机或选择照片，就可以重新拍摄提问的对象。',
      ko: '카메라를 켜거나 사진을 고르면, 질문 대상을 다시 찍을 수 있습니다.',
    },
    not_configured_title: { ja: 'まだ準備できていません', en: 'Not available yet', zh: '还没有准备好', ko: '아직 준비되지 않았습니다' },
    timeout_title: {
      ja: 'AIの応答に時間がかかりすぎました',
      en: 'The AI took too long to respond',
      zh: 'AI 的回应花了太长时间',
      ko: 'AI의 응답에 시간이 너무 오래 걸렸습니다',
    },
    timeout_text: { ja: 'もう一度お試しください。', en: 'Please try again.', zh: '请再试一次。', ko: '다시 시도해 주세요.' },
    depth_end_title: { ja: 'ここまで深掘りできます', en: 'End of this thread', zh: '可以深入到这里', ko: '여기까지 깊이 알아볼 수 있습니다' },
    report_sending: { ja: '送っています…', en: 'Sending…', zh: '正在发送…', ko: '보내는 중…' },
    report_sent: { ja: '報告を送りました。', en: 'The report was sent.', zh: '报告已发送。', ko: '신고를 보냈습니다.' },
    report_failed: {
      ja: '報告を送れませんでした。質問はそのまま残っています。',
      en: 'The report could not be sent. Your question is still here.',
      zh: '没能发送报告。问题仍然保留着。',
      ko: '신고를 보내지 못했습니다. 질문은 그대로 남아 있습니다.',
    },
    /* タグを選んで「この問いを深掘りする」を押したときの質問（デモでない通常のAI利用）。what を最初に聞き、how/why を次の候補にする。{x} はタグ名。ただし ko の {x} は助詞つきの主題「‘X’은/는」または「‘X’, 이것은」（ask-sheet が組み立てる） */
    tag_q_what: { ja: '「{x}」は、どういうものですか？', en: 'What is “{x}”?', zh: '“{x}”是什么？', ko: '{x} 무엇인가요?' },
    tag_q_how: {
      ja: '「{x}」は、どうやって作られ、使われるのですか？',
      en: 'How is “{x}” made or used?',
      zh: '“{x}”是怎么做的，又是怎么用的？',
      ko: '{x} 어떻게 만들고, 어떻게 쓰나요?',
    },
    tag_q_why: {
      ja: '「{x}」は、なぜこの形をしているのですか？',
      en: 'Why does “{x}” look the way it does?',
      zh: '“{x}”为什么是这个样子？',
      ko: '{x} 왜 이런 모양인가요?',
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
    return spoken(lang);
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
