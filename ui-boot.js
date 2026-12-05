/**
 * 最初の描画で表示言語を決める。main.js（type=module）は three.js の
 * ダウンロードを待つので、ここはネットワークを待たない。
 * 優先順位は main.js と同じ（main.js は currentUiLang をそのまま使う）:
 * ?lang= → セッションに残した lang → localStorage → 端末の言語（対応する最初のもの）→ en。
 * キーレス案内（#keyless-notice）も、出る見込みなら最初の描画から文言付きで出す（レイアウトのずれを防ぐ）。
 * index.html の head に同じ内容がインラインで入っている（テストで一致を確認する）。
 */
(function (global) {
  'use strict';

  var DOC = { en: 'en', ja: 'ja', zh: 'zh-Hans', ko: 'ko' };
  var SHORT = { en: 'EN', zh: '中文', ko: '한국어', ja: 'あ' };
  var STRINGS = {
    settings_open: { en: 'Settings', zh: '设置', ko: '설정', ja: '設定' },
    theme_to_dark: { en: 'Dark', zh: '深色', ko: '다크', ja: 'ダーク' },
    theme_to_light: { en: 'Light', zh: '浅色', ko: '라이트', ja: 'ライト' },
    status_idle: { en: 'Camera not started', zh: '摄像头未启动', ko: '카메라 시작 전', ja: 'カメラ未起動' },
    photo_toggle_visible: { en: 'Show or hide the translation', zh: '显示或隐藏翻译', ko: '번역 표시/숨기기', ja: '翻訳を表示/非表示にする' },
    photo_toggle_title: { en: 'Show or hide the translation', zh: '显示或隐藏翻译结果', ko: '번역 결과 표시/숨기기', ja: '翻訳結果の表示/非表示' },
    lang_switch_title: { en: 'Switch display language', zh: '切换显示语言', ko: '표시 언어 전환', ja: '表示言語の切り替え' },
    controls_title: { en: 'Translate with AI (add-on)', zh: '用 AI 扩展翻译（附加功能）', ko: 'AI로 확장 번역하기(추가 기능)', ja: 'AIで拡張翻訳する（追加機能）' },
    controls_hint_camera: {
      en: 'You can translate without the camera: pick a photo, type, or speak. Taking a photo still needs the camera.',
      zh: '没有摄像头也可以翻译：选择照片、输入文字或说话。拍照仍需要摄像头。',
      ko: '카메라 없이도 번역할 수 있습니다. 사진을 고르거나, 글을 입력하거나, 말해 보세요. 사진 촬영에는 카메라가 필요합니다.',
      ja: 'カメラがなくても、写真を選ぶ・文字を入れる・語るで翻訳できます。写真を撮るときだけカメラが要ります',
    },
    btn_translate: { en: 'Translate', zh: '扩展翻译', ko: '확장 번역', ja: '拡張翻訳' },
    btn_record: { en: 'Speak', zh: '语音输入', ko: '말하기', ja: '語る（音声入力）' },
    btn_shutter: { en: 'Take a photo', zh: '拍照', ko: '사진 찍기', ja: '写真を撮る' },
    btn_pick: { en: 'Choose a photo', zh: '选择照片', ko: '사진 고르기', ja: '写真を選ぶ' },
    input_show: { en: 'Show the camera', zh: '对着摄像头', ko: '카메라에 보여 주기', ja: 'カメラに見せる' },
    input_speak: { en: 'Speak', zh: '说话', ko: '말하기', ja: '話しかける' },
    input_type: { en: 'Type', zh: '手动输入', ko: '직접 입력', ja: '手入力する' },
    transcript_placeholder: {
      en: 'Example: This is a carved wooden bear from Hokkaido.',
      zh: '例如：这是北海道的木雕熊。',
      ko: '예: 이것은 홋카이도의 나무 곰 조각입니다.',
      ja: '例：これは熊の木彫りです。北海道の有名な工芸品です。',
    },
    chk_speak: { en: 'Read the translation aloud', zh: '朗读翻译结果', ko: '번역 결과를 읽어 주기', ja: '翻訳した結果を読み上げる' },
    chk_demo: { en: 'Try with sample data (no API key)', zh: '用示例数据试试（无需 API 密钥）', ko: '샘플 데이터로 시험 (API 키 불필요)', ja: 'デモデータで試す（APIキー不要）' },
    // キーレス案内（#keyless-notice）。正本は i18n.js の同名キー（テストで一致を確認する）
    keyless_notice_facility: {
      en: 'Registered spots at this facility are shown without an API key. AI-generated translation is an add-on feature (a Gemini API key is required to use it).',
      zh: '本设施的登记景点无需 API 密钥即可显示。AI 扩展翻译是附加功能（使用时需要 Gemini API 密钥）。',
      ko: '이 시설의 등록 스팟은 API 키 없이 표시할 수 있습니다. AI 확장 번역은 추가 기능입니다(이용하려면 Gemini API 키가 필요합니다).',
      ja: 'この施設の登録スポットは、APIキーなしで表示できます。AIによる拡張翻訳は追加機能です（利用にはGemini APIキーが必要です）。',
    },
    keyless_notice_plain: {
      en: 'AI-generated translation is an add-on feature and needs a Gemini API key (add one from Settings, top right). Registered spots are shown without a key.',
      zh: 'AI 扩展翻译是附加功能，使用时需要 Gemini API 密钥（可在右上角“设置”中添加）。登记景点无需密钥即可显示。',
      ko: 'AI 확장 번역은 추가 기능이며 Gemini API 키가 필요합니다(오른쪽 위 “설정”에서 등록할 수 있습니다). 등록 스팟은 키 없이 표시됩니다.',
      ja: 'AIによる拡張翻訳は追加機能です。利用にはGemini APIキーが必要です（右上の「設定」から登録できます）。登録スポットの表示にはキーは不要です。',
    },
    try_demo: { en: 'Try the demo', zh: '试用演示', ko: '데모로 해 보기', ja: 'デモで試す' },
  };
  // engine/translate-engine.js の KEY_STORAGE と同じ（テストで一致を確認する）
  var API_KEY_STORAGE = 'etw_gemini_api_key';

  function normalizeUiLang(value) {
    if (typeof value !== 'string') return null;
    var v = value.trim().toLowerCase().replace(/_/g, '-');
    if (!v) return null;
    var primary = v.split('-')[0];
    return primary === 'en' || primary === 'zh' || primary === 'ko' || primary === 'ja' ? primary : null;
  }

  function deviceLang(list) {
    var items = list;
    if (typeof items === 'string') items = [items];
    if (!items || !items.length) return 'en';
    for (var i = 0; i < items.length; i++) {
      var code = normalizeUiLang(items[i]);
      if (code) return code;
    }
    return 'en';
  }

  function deviceLanguages() {
    try {
      if (typeof navigator === 'undefined') return [];
      if (navigator.languages && navigator.languages.length) return navigator.languages;
      if (navigator.language) return [navigator.language];
    } catch (e) {}
    return [];
  }

  function resolveUiLang(opts) {
    opts = opts || {};
    var url = null;
    try { url = new URL(opts.href || '', 'https://culturelens.jp'); } catch (e) { url = null; }
    var qLang = url ? normalizeUiLang(url.searchParams.get('lang')) : null;
    var segs = url ? url.pathname.split('/').filter(function (s) { return s !== ''; }) : [];
    var hasPathEntry = false;
    for (var i = 0; i + 1 < segs.length; i++) {
      if (segs[i] === 'f' || segs[i] === 's' || segs[i] === 't') hasPathEntry = true;
    }
    var hasQueryEntry = false;
    if (url) {
      var p = url.searchParams;
      hasQueryEntry = !!(p.get('f') || p.get('s') || p.get('t') || p.get('ctx') || p.get('preview'));
    }
    var stored = normalizeUiLang(opts.localLang);
    var sessionLang = null;
    if (!qLang && !hasPathEntry && !hasQueryEntry && opts.sessionRaw) {
      try {
        var saved = JSON.parse(opts.sessionRaw);
        if (saved && saved.v === 1) sessionLang = normalizeUiLang(saved.lang);
      } catch (e) { sessionLang = null; }
    }
    // 自動判定は保存しない。保存するのは利用者が選んだ言語と ?lang= だけ（main.js の既存の規則）。
    var detected = deviceLang(opts.languages != null ? opts.languages : deviceLanguages());
    if (qLang) return qLang;
    if (hasPathEntry || hasQueryEntry) return stored || detected;
    return sessionLang || stored || detected;
  }

  function currentUiLang() {
    var localLang = null;
    var sessionRaw = null;
    var href = '';
    try { localLang = localStorage.getItem('etw_result_lang'); } catch (e) {}
    try { sessionRaw = sessionStorage.getItem('cl_facility_context'); } catch (e) {}
    try { href = location.href; } catch (e) {}
    return resolveUiLang({
      href: href,
      localLang: localLang,
      sessionRaw: sessionRaw,
      languages: deviceLanguages(),
    });
  }

  // 施設を開いたか（main.js の facilityIsOpen(facilityContext) と同じ結果）。
  // URL の解釈は facility-context.js の parseFacilityContext／init と同じ規則:
  // URL に文脈（f/s/t、?lang=、?ctx=、?preview=1）があればそれを使い、無ければセッションの保存分を使う。
  function facilityOpenFrom(href, sessionRaw) {
    var u = null;
    try { u = new URL(href || '', 'https://culturelens.jp'); } catch (e) { u = null; }
    var source = null;
    var hasUrlContext = false;
    if (u) {
      var slug = /^[A-Za-z0-9][A-Za-z0-9_-]*$/;
      var code = /^[A-Za-z0-9]+$/;
      var segs = u.pathname.split('/').filter(function (s) { return s !== ''; }).map(function (s) {
        try { return decodeURIComponent(s); } catch (e) { return s; }
      });
      for (var i = 0; i + 1 < segs.length && !source; i++) {
        var val = segs[i + 1].trim();
        if (segs[i] === 'f' && slug.test(val)) source = 'facility';
        else if (segs[i] === 's' && code.test(val)) source = 'spot';
        else if (segs[i] === 't' && slug.test(val)) source = 'tour';
      }
      var p = u.searchParams;
      if (!source) {
        if (slug.test((p.get('f') || '').trim())) source = 'facility';
        else if (code.test((p.get('s') || '').trim())) source = 'spot';
        else if (slug.test((p.get('t') || '').trim())) source = 'tour';
      }
      var ctx = (p.get('ctx') || '').trim();
      hasUrlContext = !!(source || normalizeUiLang(p.get('lang'))
        || (ctx && ctx.length <= 64) || p.get('preview') === '1');
    }
    if (hasUrlContext) return !!source;
    if (!sessionRaw) return false;
    try {
      var saved = JSON.parse(sessionRaw);
      return !!(saved && saved.v === 1
        && (saved.source === 'facility' || saved.source === 'spot' || saved.source === 'tour'));
    } catch (e) { return false; }
  }

  // 最初の描画でキーレス案内を出すか。main.js の updateKeylessNotice（keyless-mode.js の
  // resolveAccess）の起動直後の結果と同じにする: キーなし・デモオフ（?demo=1|true でない）なら出す。
  // 登録コンテンツは施設パックからしか来ないので、起動時点では「無い」とみなす。
  // 戻り値: null（出さない）／'keyless_notice_facility'／'keyless_notice_plain'
  function keylessNoticeKey(opts) {
    opts = opts || {};
    if (opts.hasApiKey || opts.demoChecked) return null;
    var url = null;
    try { url = new URL(opts.href || '', 'https://culturelens.jp'); } catch (e) { url = null; }
    var demo = url ? url.searchParams.get('demo') : null;
    if (demo === '1' || demo === 'true') return null;
    return facilityOpenFrom(opts.href, opts.sessionRaw) ? 'keyless_notice_facility' : 'keyless_notice_plain';
  }

  function applyKeylessNotice(doc, lang) {
    var box = doc.getElementById('keyless-notice');
    if (!box) return;
    var hasKey = false;
    var sessionRaw = null;
    var href = '';
    try { hasKey = !!localStorage.getItem(API_KEY_STORAGE); } catch (e) {}
    try { sessionRaw = sessionStorage.getItem('cl_facility_context'); } catch (e) {}
    try { href = location.href; } catch (e) {}
    var demoBox = doc.getElementById('chk-demo');
    var key = keylessNoticeKey({
      hasApiKey: hasKey,
      demoChecked: !!(demoBox && demoBox.checked),
      href: href,
      sessionRaw: sessionRaw,
    });
    if (!key) { box.classList.add('hidden'); return; }
    var docLang = DOC[lang] || 'en';
    var text = doc.getElementById('keyless-notice-text');
    if (text) { text.textContent = line(lang, key); text.lang = docLang; }
    var btn = doc.getElementById('btn-try-demo');
    if (btn) { btn.textContent = line(lang, 'try_demo'); btn.lang = docLang; }
    box.classList.remove('hidden');
  }

  function inputSeparator(lang) {
    if (lang === 'ja') return '／';
    if (lang === 'zh' || lang === 'ko') return ' · ';
    return ' / ';
  }

  function line(lang, key) {
    var row = STRINGS[key];
    if (!row) return '';
    return row[lang] || row.ja || '';
  }

  function applyEarlyChrome(doc, lang) {
    function setText(id, text) {
      var el = doc.getElementById(id);
      if (el) el.textContent = text;
    }
    setText('lang-short', SHORT[lang] || SHORT.ja);
    var langBtn = doc.getElementById('btn-lang');
    if (langBtn) langBtn.title = line(lang, 'lang_switch_title');
    setText('settings-label', line(lang, 'settings_open'));
    setText('theme-label-to-dark', line(lang, 'theme_to_dark'));
    setText('theme-label-to-light', line(lang, 'theme_to_light'));
    var chip = doc.getElementById('status-chip');
    if (chip && !chip.getAttribute('data-status-key')) chip.textContent = line(lang, 'status_idle');
    setText('toggle-label', line(lang, 'photo_toggle_visible'));
    var toggle = doc.getElementById('btn-toggle-result');
    if (toggle) {
      toggle.title = line(lang, 'photo_toggle_title');
      toggle.setAttribute('aria-label', line(lang, 'photo_toggle_visible'));
    }
    setText('controls-title', line(lang, 'controls_title'));
    setText('controls-hint', line(lang, 'controls_hint_camera'));
    setText('translate-label', line(lang, 'btn_translate'));
    setText('record-label', line(lang, 'btn_record'));
    setText('shutter-label', line(lang, 'btn_shutter'));
    setText('pick-label', line(lang, 'btn_pick'));
    setText('input-method-camera', line(lang, 'input_show'));
    setText('input-method-speak', line(lang, 'input_speak'));
    setText('input-method-type', line(lang, 'input_type'));
    var sep = inputSeparator(lang);
    var seps = doc.querySelectorAll ? doc.querySelectorAll('.input-sep') : [];
    for (var i = 0; i < seps.length; i++) seps[i].textContent = sep;
    var field = doc.getElementById('transcript');
    if (field) field.placeholder = line(lang, 'transcript_placeholder');
    setText('lbl-speak', line(lang, 'chk_speak'));
    setText('lbl-demo', line(lang, 'chk_demo'));
    applyKeylessNotice(doc, lang);
    if (doc.documentElement) {
      doc.documentElement.lang = DOC[lang] || 'en';
      doc.documentElement.setAttribute('data-ui-lang', lang);
      doc.documentElement.setAttribute('data-i18n-ready', '1');
    }
  }

  // ラベルの矩形が重なるとき、右のラベルを上へ（足りなければ横へ）ずらす。
  // items は { cx, cy, hw, hh }。戻り値は同じ順の新しい中心。
  function separateLabelCenters(items, gap, bounds) {
    var out = items.map(function (it) {
      return { cx: it.cx, cy: it.cy, hw: it.hw, hh: it.hh };
    });
    var pad = gap > 0 ? gap : 0;
    function overlaps(a, b) {
      return (a.hw + b.hw + pad) - Math.abs(a.cx - b.cx) > 0
        && (a.hh + b.hh + pad) - Math.abs(a.cy - b.cy) > 0;
    }
    for (var pass = 0; pass < 8; pass++) {
      var moved = false;
      for (var i = 0; i < out.length; i++) {
        for (var j = i + 1; j < out.length; j++) {
          var a = out[i], b = out[j];
          if (!overlaps(a, b)) continue;
          var mover = a.cx >= b.cx ? a : b;
          var other = mover === a ? b : a;
          var above = other.cy + other.hh + mover.hh + pad;
          var maxC = bounds.maxY - mover.hh;
          var minC = bounds.minY + mover.hh;
          if (above <= maxC) mover.cy = above;
          else {
            var below = other.cy - other.hh - mover.hh - pad;
            if (below >= minC) mover.cy = below;
            else {
              var dir = mover.cx >= other.cx ? 1 : -1;
              var nx = other.cx + dir * (other.hw + mover.hw + pad);
              var minX = bounds.minX + mover.hw;
              var maxX = bounds.maxX - mover.hw;
              mover.cx = Math.min(maxX, Math.max(minX, nx));
            }
          }
          moved = true;
        }
      }
      if (!moved) break;
    }
    return out;
  }

  var api = {
    DOC: DOC,
    SHORT: SHORT,
    STRINGS: STRINGS,
    normalizeUiLang: normalizeUiLang,
    deviceLang: deviceLang,
    resolveUiLang: resolveUiLang,
    currentUiLang: currentUiLang,
    inputSeparator: inputSeparator,
    API_KEY_STORAGE: API_KEY_STORAGE,
    facilityOpenFrom: facilityOpenFrom,
    keylessNoticeKey: keylessNoticeKey,
    applyKeylessNotice: applyKeylessNotice,
    applyEarlyChrome: applyEarlyChrome,
    separateLabelCenters: separateLabelCenters,
  };

  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  global.CultureLensUiBoot = api;
})(typeof window !== 'undefined' ? window : globalThis);
