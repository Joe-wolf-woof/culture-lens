/**
 * 案C: 入口を、1つのボトムシートの会話にまとめる。
 * - カメラ上の「見たものを聞く」
 * - 好奇心フックの「この問いを深掘りする」（フックの問いを最初の質問として送る）。
 *   タグ（写真のピンかタグカード）を選んでから押すと、そのタグについての質問を最初に送る（hookEntryFor）。
 *   タグごとの「このタグについて聞く」は廃止し、この1つにまとめた。
 *
 * 画像は質問の瞬間のフレームだけを最初の1回送る。2段目以降はテキスト。
 * 端末にも、プロキシを使う場合の中継先にも、画像は保存しない。ログにも出さない。
 * 既存の翻訳結果は、上限で質問が止まっても消さない。
 */
(function (global) {
  'use strict';

  var DEPTH_MAX = 3;
  var state = emptyState();
  var nodes = null;
  var recognition = null;
  var previewMode = false;
  var previewLang = 'ja';
  var previewName = 'entry';
  var returnFocus = null;

  function emptyState() {
    return {
      open: false,
      origin: 'scene',
      tagTitle: '',
      hookQuestion: '',
      hookFollow: [],
      objectName: '',
      targetCollapsed: false,
      target: null,
      turns: [],
      status: 'idle',
      error: null,
      staffOpen: false,
      demo: false,
      demoSubject: '',
      registered: false,
      tagIndex: -1,
      sceneNote: '',
    };
  }

  function copy() { return global.CultureLensAskCopy; }

  function reportsEnabled() {
    var cfg = global.CultureLensAiConfig && global.CultureLensAiConfig.current && global.CultureLensAiConfig.current();
    return !!(cfg && cfg.reportAnswers === true);
  }
  function engine() { return global.CultureLensAskEngine; }
  function page() { return global.CultureLensPage || null; }

  function lang() {
    if (previewMode) return previewLang;
    var p = page();
    // main.js が未読込のときも、初回描画と同じ言語決定（ui-boot: ?lang → 保存値 → 端末の言語）に従う
    var boot = global.CultureLensUiBoot;
    var value = p && p.getLang ? p.getLang()
      : (boot && boot.currentUiLang ? boot.currentUiLang() : 'en');
    return value === 'ja' || value === 'en' || value === 'zh' || value === 'ko' ? value : 'en';
  }

  function uiLang() { return copy().uiLang(lang()); }

  function t(key, vars) { return vars ? copy().fill(lang(), key, vars) : copy().t(lang(), key); }

  function el(tag, className) {
    var node = document.createElement(tag);
    if (className) node.className = className;
    return node;
  }

  function icon(name) {
    if (document.getElementById('p-' + name) || document.getElementById(name)) {
      var id = document.getElementById('p-' + name) ? 'p-' + name : name;
      return '<svg class="pict ask-icon" aria-hidden="true" focusable="false"><use href="#' + id + '"/></svg>';
    }
    if (name === 'mic') return '<svg class="ask-icon" viewBox="0 0 24 24" aria-hidden="true"><rect x="9" y="3" width="6" height="10" rx="3" fill="currentColor"/><path d="M7 11a5 5 0 0 0 10 0" fill="none" stroke="currentColor" stroke-width="2"/><path d="M12 16v3M9 20h6" stroke="currentColor" stroke-width="2"/></svg>';
    return '<svg class="ask-icon" viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6.5h10.5a2 2 0 0 1 2 2V14a2 2 0 0 1-2 2H10l-3.2 2.2V16H6a2 2 0 0 1-2-2V8.5a2 2 0 0 1 2-2z" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"/></svg>';
  }

  function ensure() {
    if (nodes) return nodes;
    var sheet = el('div', 'ask-sheet');
    sheet.id = 'ask-sheet';
    sheet.hidden = true;
    sheet.setAttribute('role', 'dialog');
    sheet.setAttribute('aria-modal', 'true');
    sheet.setAttribute('aria-labelledby', 'ask-sheet-title');

    var head = el('div', 'ask-head');
    var title = el('h2');
    title.id = 'ask-sheet-title';
    var badge = el('span', 'ask-example');
    badge.hidden = true;
    var close = el('button', 'ask-close');
    close.type = 'button';
    close.id = 'ask-close';
    close.textContent = '×';
    head.append(title, badge, close);

    var target = el('div', 'ask-target');
    var toggle = el('button', 'ask-target-toggle');
    toggle.type = 'button';
    toggle.id = 'ask-target-toggle';
    toggle.addEventListener('click', function () {
      state.targetCollapsed = !state.targetCollapsed;
      paintChrome();
    });
    var thumb = el('img', 'ask-thumb');
    thumb.id = 'ask-thumb';
    thumb.alt = '';
    var copyBox = el('div', 'ask-target-copy');
    var kicker = el('div', 'ask-kicker');
    var label = el('div', 'ask-target-label');
    copyBox.append(kicker, label);
    var retake = el('button', 'ask-retake');
    retake.type = 'button';
    retake.id = 'ask-retake';
    target.append(toggle, thumb, copyBox, retake);

    var thread = el('div', 'ask-thread');
    thread.id = 'ask-thread';

    var footer = el('div', 'ask-footer');
    var row = el('div', 'ask-input-row');
    var mic = el('button', 'ask-mic');
    mic.type = 'button';
    mic.id = 'ask-mic';
    var input = el('input', 'ask-input');
    input.id = 'ask-input';
    input.type = 'text';
    input.autocomplete = 'off';
    var send = el('button', 'ask-send');
    send.type = 'button';
    send.id = 'ask-send';
    send.textContent = '↑';
    row.append(mic, input, send);
    var micNote = el('p', 'ask-mic-note');
    micNote.hidden = true;
    var notice = el('p', 'ask-notice');
    notice.id = 'ask-notice';
    footer.append(row, micNote, notice);

    sheet.append(head, target, thread, footer);
    document.body.appendChild(sheet);

    close.addEventListener('click', closeSheet);
    retake.addEventListener('click', retakeTarget);
    send.addEventListener('click', function () { submit(input.value, { retry: false }); });
    input.addEventListener('keydown', function (e) {
      if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); submit(input.value, { retry: false }); }
    });
    mic.addEventListener('click', toggleMic);
    thread.addEventListener('click', onThreadClick);

    nodes = { sheet: sheet, title: title, badge: badge, close: close, thumb: thumb, kicker: kicker, label: label, retake: retake, toggle: toggle, thread: thread, input: input, send: send, mic: mic, micNote: micNote, notice: notice };
    return nodes;
  }

  function userTurns() {
    return state.turns.filter(function (turn) { return turn.role === 'user'; });
  }

  function paintChrome() {
    var ui = ensure();
    var l = lang();
    ui.sheet.lang = l === 'zh' ? 'zh-Hans' : l === 'ko' ? 'ko' : l;
    ui.title.textContent = t('sheet_title');
    ui.close.setAttribute('aria-label', t('close'));
    ui.badge.textContent = t('example');
    ui.badge.hidden = !state.demo;
    ui.sheet.classList.toggle('is-target-collapsed', !!state.targetCollapsed);
    ui.toggle.textContent = t(state.targetCollapsed ? 'show_target' : 'hide_target');
    ui.kicker.textContent = t('target_kicker');
    ui.label.textContent = targetLabel();
    ui.retake.textContent = t('retake');
    ui.thumb.alt = targetLabel();
    if (state.target && state.target.thumb) {
      ui.thumb.hidden = false;
      ui.thumb.src = state.target.thumb;
    } else {
      ui.thumb.hidden = true;
      ui.thumb.removeAttribute('src');
    }
    var first = userTurns().length === 0;
    ui.input.placeholder = first ? t('placeholder_first') : t('placeholder');
    ui.send.setAttribute('aria-label', t('send'));
    ui.send.disabled = state.status === 'loading';
    ui.mic.setAttribute('aria-label', t('mic'));
    ui.mic.innerHTML = icon('mic');
    var transport = global.CultureLensTransport;
    var proxy = transport && transport.mode && transport.mode() === 'proxy';
    ui.notice.textContent = t(proxy ? 'notice_proxy' : 'notice_direct');
    paintThread();
  }

  function targetLabel() {
    var name = state.objectName || '';
    var users = userTurns();
    var asked = users.length ? users[users.length - 1].text : (state.hookQuestion || '');
    if (name && asked && name.replace(/\s+/g, ' ').trim() === String(asked).replace(/\s+/g, ' ').trim()) name = '';
    if (name) return name;
    if (!state.target) return t('target_none');
    return t(state.target.labelKey || 'target_live');
  }

  function paintThread() {
    var ui = ensure();
    var thread = ui.thread;
    thread.replaceChildren();
    if (lang() !== 'ja' && lang() !== 'en' && !state.demo) {
      thread.appendChild(el('p', 'ask-fallback')).textContent = t('lang_fallback');
    }
    if (!state.turns.length && state.status !== 'loading' && state.status !== 'error') {
      thread.appendChild(emptyBlock());
      return;
    }
    var users = userTurns();
    var lastUser = users[users.length - 1];
    var lastAssistant = null;
    state.turns.forEach(function (turn) { if (turn.role === 'assistant') lastAssistant = turn; });
    state.turns.forEach(function (turn) {
      if (turn.role === 'user') {
        thread.appendChild(previousLine(turn));
        if (turn === lastUser && turn.depth >= 2) {
          var depth = el('p', 'ask-depth');
          depth.textContent = t('depth', { n: turn.depth });
          thread.appendChild(depth);
        }
      } else if (turn === lastAssistant) {
        thread.appendChild(answerBlock(turn, state.status === 'idle'));
      }
    });
    if (state.status === 'loading') thread.appendChild(loadingBlock());
    if (state.status === 'error') thread.appendChild(errorBlock());
    var newest = thread.lastElementChild;
    if (newest) newest.setAttribute('data-newest', '1');
    scrollThreadToNewest();
  }

  function scrollThreadToNewest() {
    var thread = nodes.thread;
    var labels = thread.querySelectorAll('.ask-answer-label');
    var heading = labels.length ? labels[labels.length - 1] : thread.querySelector('[data-newest]');
    if (!heading) { thread.scrollTop = 0; return; }
    var align = function () {
      var threadBox = thread.getBoundingClientRect();
      var headingBox = heading.getBoundingClientRect();
      var delta = headingBox.top - threadBox.top;
      thread.scrollTop += delta - 12;
      var again = heading.getBoundingClientRect().top - thread.getBoundingClientRect().top;
      if (again < 8) thread.scrollTop -= (8 - again);
    };
    align();
    if (global.requestAnimationFrame) global.requestAnimationFrame(align);
  }

  function emptyBlock() {
    var box = el('div', 'ask-empty');
    var h = el('h3');
    h.textContent = t('empty_title');
    var p = el('p');
    p.textContent = t('empty_body');
    box.append(h, p);
    seedChips().forEach(function (item) { box.appendChild(chipButton(item.label, item.question)); });
    if (!previewMode && demoSampleGuideFor(state)) {
      var note = el('p', 'ask-sample-note');
      note.textContent = t('demo_sample_note');
      var go = actionButton('ask-try-sample', 'sample', t('demo_sample_try'));
      go.dataset.sample = DEMO_SAMPLE_DISH.id;
      var row = el('div', 'ask-error-actions'); // ボタンの並びは既存の行の見た目を使う
      row.appendChild(go);
      box.append(note, row);
    }
    return box;
  }

  /* デモの登録スポット（見本 id なし）では用意した質問が無いので、チップの代わりに見本の料理へ案内する（純関数）。 */
  function demoSampleGuideFor(s) {
    s = s || {};
    var ids = (engine() && engine().SAMPLE_IDS) || [];
    return !!(s.demo && s.registered && ids.indexOf(s.demoSubject) === -1);
  }

  /* 案内の行き先。デモの既存の入口（入力欄に書いて翻訳 → pickDemoSample が入力に近い見本を出す）を使う。
     '寿司' は translate-engine.js の見本 sushi のキーワード。 */
  var DEMO_SAMPLE_DISH = { id: 'sushi', input: '寿司' };

  function trySampleDish() {
    var field = document.getElementById('transcript');
    var run = document.getElementById('btn-translate');
    if (!field || !run) return;
    field.value = DEMO_SAMPLE_DISH.input;
    closeSheet();
    run.click();
  }

  function seedChips() {
    if (!previewMode) return seedChipsFor(state, lang());
    return [
      { label: t('suggest_what'), question: t('suggest_what') },
      { label: t('suggest_use'), question: t('suggest_use') },
    ];
  }

  /* 最初の候補（純関数。「見たものを聞く」の空状態）。
     デモでは用意した質問だけを出す（見本が特定できなければ出さない。定型文が返る質問を提案しない）。 */
  function seedChipsFor(s, l) {
    s = s || {};
    l = l || 'en';
    if (s.demo) {
      var eng = engine();
      var list = eng && eng.demoEntryChips && s.demoSubject ? eng.demoEntryChips(s.demoSubject, 'scene') : [];
      var out = [];
      list.forEach(function (chip) {
        var text = chipTextFor(chip, l);
        if (text) out.push({ label: text, question: text });
      });
      return out;
    }
    return [
      { label: copy().t(l, 'suggest_what'), question: copy().t(l, 'suggest_what') },
      { label: copy().t(l, 'suggest_use'), question: copy().t(l, 'suggest_use') },
    ];
  }

  /* タグについての質問（デモでない通常のAI利用）。4言語の文を持つ候補の形で返す。
     ko の助詞は ask-engine の koTopic と同じ規則（最後のハングルに終声→은、なし→는、ハングル以外→「‘X’, 이것은」） */
  function tagQuestionChip(key, title) {
    title = String(title);
    var last = title.charCodeAt(title.length - 1);
    var subject = last >= 0xac00 && last <= 0xd7a3
      ? '‘' + title + '’' + ((last - 0xac00) % 28 ? '은' : '는')
      : '‘' + title + '’, 이것은';
    // 置換は関数で渡す（タグ名に $ があっても崩れないように）
    var q = function (l) { return copy().t(l, key).replace('{x}', function () { return l === 'ko' ? subject : title; }); };
    return { q: q('en'), q_ja: q('ja'), q_zh: q('zh'), q_ko: q('ko') };
  }

  /* 「この問いを深掘りする」で最初に送る質問（純関数）。
     s: { demo, hookQuestion, demoSubject, sampleId, facilityId, tagIndex, tagTitle }
     タグを選んでいなければフックの問いそのもの。選んでいれば、そのタグについての質問にする:
     デモは用意した質問（ask-engine の demoTagEntry。用意が無ければフックの問いのまま）、
     デモでなければ tag_q_what。follow は最初の答えのあとに出す、同じタグの残りの質問。 */
  function hookEntryFor(s, l) {
    s = s || {};
    l = l || 'en';
    var hook = String(s.hookQuestion || '').replace(/\s+/g, ' ').trim();
    var plain = { question: hook, follow: [] };
    var title = String(s.tagTitle || '').replace(/\s+/g, ' ').trim();
    var index = Number(s.tagIndex);
    var picked = s.tagIndex !== null && s.tagIndex !== undefined && s.tagIndex !== '' && Number.isInteger(index) && index >= 0;
    if (!picked) return plain;
    if (s.demo) {
      var eng = engine();
      if (!eng || !eng.demoTagEntry) return plain;
      var subject = s.demoSubject || eng.subjectFor(hook, s.sampleId || '');
      var entry = subject ? eng.demoTagEntry(subject, index, s.facilityId || '') : null;
      if (!entry) return plain;
      return { question: chipTextFor(entry.first, l), follow: entry.follow };
    }
    if (!title) return plain;
    return {
      question: chipTextFor(tagQuestionChip('tag_q_what', title), l),
      follow: [tagQuestionChip('tag_q_how', title), tagQuestionChip('tag_q_why', title)],
    };
  }

  /* 最初の答えの候補の前に、同じタグの残りの質問を置く（同じ質問は1つにする） */
  function withFollow(follow, chips) {
    var out = [];
    var seen = {};
    (follow || []).concat(chips || []).forEach(function (chip) {
      var key = chip && (chip.q_ja || chip.q);
      if (!key || seen[key]) return;
      seen[key] = true;
      out.push(chip);
    });
    return out;
  }

  /* 質問の照合用の鍵。空白・かぎ括弧・引用符・句読点・疑問符の違いは同じ質問として扱う */
  function askKey(text) {
    return String(text || '').replace(/[\s「」『』“”‘’"'、。，,．.？?！!・：:（）()]/g, '').toLowerCase();
  }

  function chipAskedIn(chip, keys) {
    if (!chip) return false;
    return ['q', 'q_ja', 'q_zh', 'q_ko'].some(function (k) { return !!chip[k] && !!keys[askKey(chip[k])]; });
  }

  /* 答えのあとに出す「次に聞きたくなる質問」（純関数）。
     depth 1 は同じタグの残りの質問（follow）を前に置く。それまでに聞いた質問（asked。いま答えた質問を含む）は、
     どの言語の文で一致しても外す（同じ質問は1つにする）。外した結果0件になったら、デモは見本の用意した質問の
     うちまだ聞いていないものを補い（ask-engine の demoUnaskedChips）、それでも無ければ（またはデモでなければ）
     exhausted: true（上限の案内を出す）。元から候補が無い答えは、従来どおり何も出さない。 */
  function nextChipsFor(s) {
    s = s || {};
    var depth = Number(s.depth) || 1;
    var follow = s.follow || [];
    var base = depth === 1 && follow.length ? withFollow(follow, s.chips) : (s.chips || []);
    var asked = (s.asked || []).filter(Boolean);
    var keys = {};
    asked.forEach(function (q) { var k = askKey(q); if (k) keys[k] = true; });
    var out = [];
    var seen = {};
    var removed = 0;
    base.forEach(function (chip) {
      if (!chip) return;
      if (chipAskedIn(chip, keys)) { removed++; return; }
      var k = askKey(chip.q_ja || chip.q);
      if (seen[k]) return;
      seen[k] = true;
      out.push(chip);
    });
    var refilled = false;
    if (!out.length && removed && depth < DEPTH_MAX && s.demo && s.subject) {
      var eng = engine();
      if (eng && eng.demoUnaskedChips) {
        out = eng.demoUnaskedChips(s.subject, asked, function (chip) { return chipAskedIn(chip, keys); }, 2);
        refilled = out.length > 0;
      }
    }
    return { chips: out, refilled: refilled, exhausted: !out.length && removed > 0 && depth < DEPTH_MAX };
  }

  function askedTexts() {
    var list = [];
    state.turns.forEach(function (turn) { if (turn.role === 'user' && turn.text) list.push(turn.text); });
    if (state.hookQuestion) list.push(state.hookQuestion);
    return list;
  }

  function previousLine(turn) {
    var p = el('p', 'ask-previous');
    p.textContent = t('previous') + turn.text;
    return p;
  }

  function userBubble(text, last) {
    var wrap = el('div', 'ask-user');
    if (last) wrap.setAttribute('data-last-user', '1');
    var p = el('p');
    p.textContent = text;
    wrap.appendChild(p);
    return wrap;
  }

  function originText() {
    if (state.origin === 'hook') return t('from_hook');
    return t('from_scene');
  }

  function answerText(turn) {
    var l = lang();
    if (l === 'ja' && turn.answer_ja) return turn.answer_ja;
    if (l === 'zh' && turn.answer_zh) return turn.answer_zh;
    if (l === 'ko' && turn.answer_ko) return turn.answer_ko;
    return turn.answer || turn.answer_ja || '';
  }

  function chipText(chip) {
    return chipTextFor(chip, lang());
  }

  function chipTextFor(chip, l) {
    if (l === 'ja' && chip.q_ja) return chip.q_ja;
    if (l === 'zh' && chip.q_zh) return chip.q_zh;
    if (l === 'ko' && chip.q_ko) return chip.q_ko;
    return chip.q || chip.q_ja || '';
  }

  function answerBlock(turn, withChips) {
    var box = el('div', 'ask-answer');
    var label = el('p', 'ask-answer-label');
    label.textContent = t('answer_label');
    box.appendChild(label);
    var sources = el('div', 'ask-sources');
    sources.appendChild(sourcePill(sourceLabelFor(turn)));
    box.appendChild(sources);
    var body = el('p', 'ask-answer-body');
    body.textContent = answerText(turn);
    box.appendChild(body);
    if (withChips && turn.depth < DEPTH_MAX && turn.chips && turn.chips.length) {
      var chipsLabel = el('p', 'ask-chips-label');
      chipsLabel.textContent = t('chips_label');
      box.appendChild(chipsLabel);
      turn.chips.slice(0, 3).forEach(function (chip) {
        var text = chipText(chip);
        if (text) box.appendChild(chipButton(text, text));
      });
    } else if (withChips && (turn.depth >= DEPTH_MAX || turn.chipsExhausted)) {
      var end = el('p', 'ask-depth-end');
      end.textContent = t('depth_end');
      box.appendChild(end);
    }
    if (reportsEnabled()) {
      var report = el('button', 'ask-report');
      report.type = 'button';
      report.dataset.action = 'report';
      report.dataset.depth = String(turn.depth);
      report.textContent = t('report_answer');
      box.appendChild(report);
    }
    return box;
  }

  /* 出典のピルは1つ。registered →「登録情報」、both →「登録情報＋AI補足」、ai と未設定 →「AI」。報告用のラベルも同じ */
  function sourceKeyFor(grounding) {
    if (grounding === 'registered') return 'source_registered';
    if (grounding === 'both') return 'source_both';
    return 'source_ai';
  }

  function sourceLabelFor(turn) {
    return t(sourceKeyFor(turn && turn.grounding));
  }

  function questionForDepth(depth) {
    var text = '';
    state.turns.forEach(function (item) {
      if (item.role === 'user' && item.depth === depth) text = item.text;
    });
    return text;
  }

  function askMode() {
    if (state.demo) return 'demo';
    var p = page();
    if (p && p.isDemo && p.isDemo()) return 'demo';
    var transport = global.CultureLensTransport;
    if (transport && transport.mode && transport.mode() === 'proxy') return 'proxy';
    return 'direct';
  }

  function sourcePill(text) {
    var s = el('span', 'ask-source');
    s.textContent = text;
    return s;
  }

  function chipButton(label, question) {
    var btn = el('button', 'ask-chip');
    btn.type = 'button';
    btn.dataset.question = question;
    btn.innerHTML = icon('bubble');
    var span = el('span');
    span.textContent = label;
    btn.appendChild(span);
    return btn;
  }

  function loadingBlock() {
    var box = el('div', 'ask-skeleton');
    box.setAttribute('aria-busy', 'true');
    box.append(el('span'), el('span'), el('span'));
    var label = el('p', 'ask-loading-label');
    label.textContent = t('loading');
    box.appendChild(label);
    return box;
  }

  function errorBlock() {
    var err = state.error || {};
    if (err.code === 'API_KEY_REQUIRED' || err.code === 'NOT_CONFIGURED') return gateBlock(err.code);
    var limit = copy().limitMessage(err.code, lang());
    if (limit) return limitBlock(limit);
    var box = el('div', 'ask-error');
    var described = describeFailure(err);
    var h = el('h3');
    h.textContent = described.title;
    var p = el('p');
    p.textContent = described.text;
    var actions = el('div', 'ask-error-actions');
    actions.append(actionButton('ask-retry', 'retry', t('retry')), actionButton('ask-edit', 'edit', t('edit')));
    box.append(h, p, actions);
    return box;
  }

  function limitBlock(limit) {
    var box = el('div', 'ask-limit');
    var p = el('p');
    p.textContent = limit.text;
    box.appendChild(p);
    if (limit.staff) {
      var actions = el('div', 'ask-limit-actions');
      actions.appendChild(actionButton('ask-staff', 'staff', t('staff_button')));
      box.appendChild(actions);
      if (state.staffOpen) {
        var card = el('div', 'ask-staff-card');
        var ja = el('p');
        ja.lang = 'ja';
        ja.textContent = copy().t('ja', 'staff_ja');
        var en = el('p');
        en.lang = 'en';
        en.textContent = copy().t('en', 'staff_en');
        card.append(ja, en);
        box.appendChild(card);
      }
    }
    return box;
  }

  function actionButton(id, action, label) {
    var btn = el('button');
    btn.type = 'button';
    btn.id = id;
    btn.dataset.action = action;
    btn.textContent = label;
    if (action === 'retry') btn.className = 'primary';
    return btn;
  }

  function gateBlock(code) {
    var box = el('div', 'ask-error');
    var h = el('h3');
    var p = el('p');
    if (code === 'NOT_CONFIGURED') {
      h.textContent = t('not_configured_title');
      p.textContent = t('not_ready') + ' ' + t('remains');
    } else {
      h.textContent = t('key_required_title');
      p.textContent = t('key_required_text') + ' ' + t('remains');
    }
    var actions = el('div', 'ask-error-actions');
    actions.append(actionButton('ask-try-demo', 'demo', t('try_demo')), actionButton('ask-edit', 'edit', t('edit')));
    box.append(h, p, actions);
    return box;
  }

  function describeFailure(err) {
    var F = global.CultureLensAiFailure;
    var base = F ? F.describeAiFailure(err, uiLang()) : null;
    var title = base ? base.title : t('timeout_title');
    var text = base ? base.text : t('timeout_text');
    if (err && err.code === 'DEPTH_CAP') {
      title = t('depth_end_title');
      text = t('depth_end');
    }
    return { title: title, text: text + (text.indexOf(t('remains')) === -1 ? ' ' + t('remains') : '') };
  }

  function onThreadClick(e) {
    var chip = e.target.closest('.ask-chip');
    if (chip) { submit(chip.dataset.question || chip.textContent, { retry: false, origin: 'chip' }); return; }
    var action = e.target.closest('[data-action]');
    if (!action) return;
    if (action.dataset.action === 'retry') {
      var users = userTurns();
      var last = users.length ? users[users.length - 1] : null;
      submit((last && last.text) || nodes.input.value, { retry: true });
    } else if (action.dataset.action === 'edit') {
      var again = userTurns();
      var text = (again.length && again[again.length - 1].text) || '';
      if (text && !nodes.input.value) nodes.input.value = text;
      nodes.input.focus();
      nodes.input.select();
    } else if (action.dataset.action === 'staff') {
      state.staffOpen = true;
      paintThread();
    } else if (action.dataset.action === 'demo') {
      tryDemoInSheet();
    } else if (action.dataset.action === 'sample') {
      trySampleDish();
    } else if (action.dataset.action === 'report') {
      var depth = Number(action.dataset.depth);
      var found = null;
      state.turns.forEach(function (item) {
        if (item.role === 'assistant' && item.depth === depth) found = item;
      });
      if (found) openAskReport(found);
    }
  }

  var pendingAskReport = null;

  function openAskReport(turn) {
    var p = page();
    var spot = p && p.getSpot ? p.getSpot() : null;
    var answer = uiLang() === 'ja' && turn.answer_ja ? turn.answer_ja : (turn.answer || turn.answer_ja || '');
    pendingAskReport = {
      question: questionForDepth(turn.depth),
      answer: answer,
      sourceLabel: sourceLabelFor(turn),
      spotId: spot && spot.spot_id ? spot.spot_id : '',
      depth: turn.depth,
      lang: lang(),
      mode: askMode(),
    };
    var modal = document.getElementById('report');
    if (!modal) return;
    modal.classList.add('ask-report-mode');
    modal.classList.remove('hidden');
    var subject = document.getElementById('report-subject');
    if (subject) {
      subject.textContent = pendingAskReport.question + '\n' + pendingAskReport.answer;
      subject.classList.remove('hidden');
    }
    var privacyEl = document.getElementById('report-privacy');
    if (privacyEl) privacyEl.textContent = t('report_privacy');
    var intro = document.getElementById('report-intro');
    if (intro) intro.classList.add('hidden');
    var title = document.getElementById('report-title');
    if (title) title.textContent = t('report_answer');
    var st = document.getElementById('report-status');
    if (st) { st.textContent = ''; st.classList.add('hidden'); st.classList.remove('ok', 'ng'); }
    var close = document.getElementById('btn-report-close');
    if (close) close.focus();
  }

  function clearAskReportMode() {
    pendingAskReport = null;
    var modal = document.getElementById('report');
    if (modal) modal.classList.remove('ask-report-mode');
    var intro = document.getElementById('report-intro');
    if (intro) intro.classList.remove('hidden');
  }

  function reportScrollBox(st) {
    var node = st && st.parentElement;
    while (node && node !== document.body && node !== document.documentElement) {
      var oy = global.getComputedStyle(node).overflowY;
      if ((oy === 'auto' || oy === 'scroll' || oy === 'overlay') && node.scrollHeight > node.clientHeight + 1) return node;
      node = node.parentElement;
    }
    return (st && st.closest && (st.closest('.compare-box') || st.closest('.modal-box'))) || null;
  }

  function showReportStatus(st, text, ok) {
    if (!st) return;
    st.textContent = text;
    st.classList.remove('hidden');
    st.classList.toggle('ok', !!ok);
    st.classList.toggle('ng', !ok);
    var scroller = reportScrollBox(st);
    if (!scroller) {
      try { st.scrollIntoView({ block: 'nearest', inline: 'nearest' }); } catch (e) { /* そのまま */ }
      return;
    }
    var pad = 8;
    var send = document.getElementById('btn-report-send');
    var anchor = (send && send.parentElement) || st;
    var a = anchor.getBoundingClientRect();
    var s = scroller.getBoundingClientRect();
    if (a.bottom > s.bottom - pad) scroller.scrollTop += a.bottom - (s.bottom - pad);
    var top = st.getBoundingClientRect().top;
    s = scroller.getBoundingClientRect();
    if (top < s.top + pad) scroller.scrollTop -= (s.top + pad) - top;
  }

  async function submitAskReport() {
    var pending = pendingAskReport;
    var st = document.getElementById('report-status');
    var Metrics = global.CultureLensMetrics;
    var failed = t('report_failed');
    if (!pending || !Metrics || !Metrics.buildAskReport || !Metrics.createSender) {
      showReportStatus(st, failed, false);
      return;
    }
    var payload = Metrics.buildAskReport(pending);
    var packed = payload ? JSON.stringify(payload) : '';
    if (!payload || packed.indexOf('inline_data') !== -1 || packed.indexOf('data:image') !== -1) {
      showReportStatus(st, failed, false);
      return;
    }
    showReportStatus(st, t('report_sending'), true);
    var res = await Metrics.createSender().sendReport(payload);
    showReportStatus(st, res && res.ok ? t('report_sent') : failed, !!(res && res.ok));
  }

  function bindAskReport() {
    var send = document.getElementById('btn-report-send');
    if (send && !send.dataset.askReport) {
      send.dataset.askReport = '1';
      send.addEventListener('click', function (e) {
        if (!pendingAskReport) return;
        e.preventDefault();
        e.stopImmediatePropagation();
        submitAskReport();
      }, true);
    }
    var open = document.getElementById('btn-report');
    if (open) open.addEventListener('click', clearAskReportMode, true);
    var close = document.getElementById('btn-report-close');
    if (close) close.addEventListener('click', clearAskReportMode);
  }

  function tryDemoInSheet() {
    var box = document.getElementById('chk-demo');
    if (box) box.checked = true;
    var users = userTurns();
    var typed = nodes && nodes.input ? nodes.input.value.trim() : '';
    var text = typed || (users.length ? users[users.length - 1].text : '');
    state.demo = true;
    state.error = null;
    state.status = 'idle';
    submit(text, { retry: users.length > 0 });
  }

  function openSheet(opener) {
    ensure();
    state.open = true;
    state.staffOpen = false;
    nodes.sheet.hidden = false;
    document.body.classList.add('ask-open');
    returnFocus = opener || document.activeElement;
    paintChrome();
    nodes.input.focus();
  }

  function closeSheet() {
    if (!nodes) return;
    state.open = false;
    nodes.sheet.hidden = true;
    document.body.classList.remove('ask-open');
    stopMic();
    if (returnFocus && returnFocus.focus) returnFocus.focus();
  }

  function onKey(e) {
    if (e.key !== 'Escape' || !state.open) return;
    e.stopPropagation();
    closeSheet();
  }

  function sceneAvailable() {
    if (previewMode) return true;
    var p = page();
    if (p && p.hasStream && p.hasStream()) return true;
    if (p && p.photoMode && p.photoMode()) return true;
    var video = document.getElementById('camera');
    if (video && video.videoWidth && !video.classList.contains('hidden')) return true;
    var photo = document.getElementById('photo');
    if (photo && photo.getAttribute('src') && !photo.classList.contains('hidden')) return true;
    return false;
  }

  function ensureSceneButton() {
    var stage = document.getElementById('stage');
    if (!stage) return;
    var btn = document.getElementById('btn-ask-scene');
    if (!btn) {
      btn = el('button');
      btn.type = 'button';
      btn.id = 'btn-ask-scene';
      btn.addEventListener('click', function () { openFrom('scene', btn); });
      stage.appendChild(btn);
    }
    var label = t('ask_scene');
    var hide = !sceneAvailable();
    var span = btn.querySelector('span');
    if (!(span && span.textContent === label && btn.hidden === hide)) {
      btn.innerHTML = icon('bubble') + '<span></span>';
      btn.querySelector('span').textContent = label;
      btn.hidden = hide;
    }
    placeSceneButton();
  }

  /* PR #4 の renderedMediaRect と同じ規則。
     写真は contain（レターボックスを除く）、カメラは cover（はみ出しを除く）。
     実際の object-fit が cover なら cover に合わせる。 */
  function renderedMediaRect(stage) {
    var W = stage.clientWidth || 1;
    var H = stage.clientHeight || 1;
    var full = { left: 0, top: 0, right: W, bottom: H, width: W, height: H };
    var photo = document.getElementById('photo');
    var video = document.getElementById('camera');
    var spot = document.getElementById('spot-photo');
    var elMedia = null;
    var iw = 0;
    var ih = 0;
    var fit = 'contain';
    if (photo && photo.getAttribute('src') && !photo.classList.contains('hidden')) {
      elMedia = photo;
      iw = photo.naturalWidth || 0;
      ih = photo.naturalHeight || 0;
    } else if (video && video.videoWidth && !video.classList.contains('hidden')) {
      elMedia = video;
      iw = video.videoWidth;
      ih = video.videoHeight;
      fit = 'cover';
    } else if (spot && spot.getAttribute('src') && spot.naturalWidth) {
      var shown = global.getComputedStyle ? global.getComputedStyle(spot).display !== 'none' : true;
      if (shown) {
        elMedia = spot;
        iw = spot.naturalWidth;
        ih = spot.naturalHeight;
        fit = 'cover';
      }
    }
    if (elMedia && global.getComputedStyle && global.getComputedStyle(elMedia).objectFit === 'cover') fit = 'cover';
    if (!iw || !ih) return full;
    var scale = fit === 'contain' ? Math.min(W / iw, H / ih) : Math.max(W / iw, H / ih);
    var dw = iw * scale;
    var dh = ih * scale;
    var ox = (W - dw) / 2;
    var oy = (H - dh) / 2;
    return {
      left: Math.max(0, ox),
      top: Math.max(0, oy),
      right: Math.min(W, ox + dw),
      bottom: Math.min(H, oy + dh),
      width: W,
      height: H,
    };
  }

  function placeSceneButton() {
    var btn = document.getElementById('btn-ask-scene');
    var stage = document.getElementById('stage');
    if (!btn || !stage || btn.hidden) return;
    var rect = renderedMediaRect(stage);
    var gap = 10;
    var btnH = Math.max(44, btn.offsetHeight || 44);
    var btnW = Math.max(44, btn.offsetWidth || 44);
    var right = Math.max(8, rect.width - rect.right + 12);
    var bottomEdge = rect.bottom - 12;
    var bar = document.getElementById('subtitle-bar');
    if (bar && !bar.classList.contains('hidden')) {
      var stageBox = stage.getBoundingClientRect();
      var barBox = bar.getBoundingClientRect();
      if (barBox.height > 1 && stageBox.height > 1) {
        var barTop = barBox.top - stageBox.top;
        bottomEdge = Math.min(bottomEdge, barTop - gap);
      }
    }
    var top = bottomEdge - btnH;
    var minTop = rect.top + 8;
    if (top < minTop) top = minTop;
    var maxRight = rect.width - rect.left - btnW - 8;
    if (right > maxRight && maxRight > 8) right = maxRight;
    btn.style.right = right + 'px';
    btn.style.left = 'auto';
    btn.style.bottom = 'auto';
    btn.style.top = Math.round(top) + 'px';
  }

  /* タグカードを押すと、そのタグを選ぶ（is-picked。写真のピンを押したときの main.js pickTagAt と同じ印）。
     もう一度押すと選択を外す。選んだまま「この問いを深掘りする」を押すと、そのタグについて聞く。 */
  function toggleTagCard(card) {
    var on = !card.classList.contains('is-picked');
    document.querySelectorAll('#tag-cards .tag-card').forEach(function (c) { c.classList.remove('is-picked'); });
    if (on) card.classList.add('is-picked');
  }

  function bindTagPick() {
    var cards = document.getElementById('tag-cards');
    if (!cards || cards.dataset.askPick) return;
    cards.dataset.askPick = '1';
    cards.addEventListener('click', function (e) {
      var target = e.target;
      if (!target || !target.closest || target.closest('button, a')) return;
      var card = target.closest('.tag-card');
      if (card) toggleTagCard(card);
    });
    cards.addEventListener('keydown', function (e) {
      if (e.key !== 'Enter' && e.key !== ' ') return;
      var card = e.target && e.target.classList && e.target.classList.contains('tag-card') ? e.target : null;
      if (!card) return;
      e.preventDefault();
      toggleTagCard(card);
    });
  }

  /* キーボードでも選べるように tab 順に入れる。写真のピンで選んだカードは main.js pickTagAt が tabIndex = -1 にするので、
     is-picked の変化で sync が走ったときに 0 へ戻す（フォーカスは pickTagAt が先に移し終えている） */
  function ensureTagCardsPickable() {
    document.querySelectorAll('#tag-cards .tag-card').forEach(function (card) {
      if (!card.hasAttribute('tabindex') || card.tabIndex < 0) card.tabIndex = 0;
    });
  }

  /* デモで表示中の見本の id（用意した入口のある見本だけ）。登録スポットなどでは空。 */
  function shownDemoSample() {
    var p = page();
    var shown = p && p.getResult ? p.getResult() : null;
    var id = shown && shown.sample_id;
    var ids = (engine() && engine().SAMPLE_IDS) || [];
    return id && ids.indexOf(id) !== -1 ? id : '';
  }

  /* デモで、フックの文が用意した質問に一致しないなら、定型文しか返らないのでボタンを出さない。 */
  function hookHasDemoAnswer(text) {
    if (previewMode) return true;
    var p = page();
    if (!(p && p.isDemo && p.isDemo())) return true;
    var shown = p.getResult ? p.getResult() : null;
    return !!(engine() && engine().subjectFor(text, shown && shown.sample_id));
  }

  function ensureHookButton() {
    var hook = document.getElementById('hook-text');
    var box = document.getElementById('gap-box');
    if (!hook || !box || box.classList.contains('hidden') || !hook.textContent.trim() || !hookHasDemoAnswer(hook.textContent.trim())) {
      var stale = box && box.querySelector('.ask-entry-hook');
      if (stale) stale.remove();
      return;
    }
    var btn = box.querySelector('.ask-entry-hook');
    if (!btn) {
      btn = el('button', 'ask-entry ask-entry-hook');
      btn.type = 'button';
      btn.addEventListener('click', function () {
        var picked = document.querySelector('#tag-cards .tag-card.is-picked');
        var pickedTitle = '';
        var pickedIndex = -1;
        if (picked) {
          pickedTitle = (picked.dataset && picked.dataset.objectName) || '';
          if (!pickedTitle && picked.querySelector('h3')) pickedTitle = picked.querySelector('h3').textContent.trim();
          var n = Number(picked.dataset && picked.dataset.tagIndex);
          if (picked.dataset && picked.dataset.tagIndex !== undefined && picked.dataset.tagIndex !== '' && Number.isInteger(n) && n >= 0) pickedIndex = n;
        }
        openFrom('hook', btn, { question: hook.textContent.trim(), pickedTitle: pickedTitle, tagTitle: pickedTitle, tagIndex: pickedIndex });
      });
      hook.insertAdjacentElement('afterend', btn);
    }
    var label = t('ask_hook');
    var span = btn.querySelector('span');
    if (span && span.textContent === label) return;
    btn.innerHTML = icon('bubble') + '<span></span>';
    btn.querySelector('span').textContent = label;
  }

  /* 【文脈】に入れる hook は、本文（main.js の guardedResult）と同じく言語ごとに判定して差し替えた文にする */
  function contextText() {
    var p = page();
    var r = p && p.getResult ? p.getResult() : null;
    if (!r) return '';
    var eng = engine();
    if (eng && eng.guardHooks) {
      var first = (r.tags || [])[0];
      r = eng.guardHooks(r, state.objectName || (first && (first.title || first.title_ja)) || '');
    }
    return [r.scene_summary, r.extended_translation, r.extended_translation_ja, r.cultural_gap, r.cultural_gap_ja, r.curiosity_hook, r.curiosity_hook_ja]
      .filter(Boolean).join('\n').slice(0, 2000);
  }

  function registeredText() {
    var p = page();
    var r = p && p.getResult ? p.getResult() : null;
    if (!r || r.source !== 'registered' || !p.getSpot) return '';
    return engine().buildRegisteredText(p.getSpot());
  }

  function priorText() {
    var lines = [];
    if (state.sceneNote) lines.push(state.sceneNote);
    state.turns.forEach(function (turn) {
      if (turn.role === 'user') lines.push('Q: ' + turn.text);
      else lines.push('A: ' + (turn.answer_ja || turn.answer || ''));
    });
    var text = lines.join('\n');
    if (text.length > 1800) text = text.slice(text.length - 1800);
    return text;
  }

  function resolveAskTarget(input) {
    input = input || {};
    var question = String(input.question || '').replace(/\s+/g, ' ').trim();
    var tagTitle = String(input.tagTitle || '').replace(/\s+/g, ' ').trim();
    var picked = String(input.pickedTitle || '').replace(/\s+/g, ' ').trim();
    var scene = String(input.sceneLabel || '').replace(/\s+/g, ' ').trim();
    var kept = String(input.objectName || '').replace(/\s+/g, ' ').trim();
    var origin = input.origin || 'scene';
    var name = '';
    if (origin === 'chip' || origin === 'text' || origin === 'retake') name = kept || picked || tagTitle || scene;
    else if (origin === 'hook') name = picked || tagTitle || scene;
    else name = picked || tagTitle || kept || scene;
    if (question && name === question) {
      var fallback = [picked, tagTitle, scene, kept].filter(function (item) { return item && item !== question; })[0] || '';
      name = fallback;
    }
    return { objectName: name, question: question };
  }

  function pickedObjectName() {
    var card = document.querySelector('#tag-cards .tag-card.is-picked');
    if (!card) return '';
    if (card.dataset && card.dataset.objectName) return card.dataset.objectName.trim();
    var heading = card.querySelector('h3');
    return heading ? heading.textContent.trim() : '';
  }

  function lockObjectName(origin, text) {
    state.objectName = resolveAskTarget({
      origin: origin,
      question: text || '',
      objectName: state.objectName,
      tagTitle: state.tagTitle,
      pickedTitle: pickedObjectName(),
      sceneLabel: t('target_live'),
    }).objectName;
  }

  function objectNameFor(origin, extra) {
    extra = extra || {};
    return resolveAskTarget({
      origin: origin,
      question: extra.question || '',
      tagTitle: extra.tagTitle || '',
      pickedTitle: extra.pickedTitle || pickedObjectName(),
      sceneLabel: t('target_live'),
      objectName: state.objectName || '',
    }).objectName;
  }

  function stageImage() {
    var photo = document.getElementById('photo');
    var spot = document.getElementById('spot-photo');
    var video = document.getElementById('camera');
    if (photo && photo.getAttribute('src') && photo.offsetParent !== null) return photo;
    if (spot && spot.getAttribute('src') && !spot.classList.contains('hidden')) return spot;
    if (video && video.videoWidth) return video;
    return null;
  }

  function thumbFromFrame(frame) {
    if (!frame) return '';
    if (typeof frame.dataUrl === 'string' && frame.dataUrl.indexOf('base64,') !== -1 && frame.dataUrl.length > 48) return frame.dataUrl;
    if (frame.data && String(frame.data).length > 32) return 'data:' + (frame.mimeType || 'image/jpeg') + ';base64,' + frame.data;
    return '';
  }

  function freezeTarget() {
    var p = page();
    var frame = null;
    var kind = 'none';
    var labelKey = 'target_none';
    if (p && p.photoMode && p.photoMode() && p.currentPhotoFrame) {
      frame = p.currentPhotoFrame();
      if (thumbFromFrame(frame)) { kind = 'photo'; labelKey = 'target_photo'; }
      else frame = null;
    }
    if (!frame && p && p.hasStream && p.hasStream() && p.captureLive) {
      frame = p.captureLive();
      if (thumbFromFrame(frame)) { kind = 'live'; labelKey = 'target_live'; }
      else frame = null;
    }
    var thumb = thumbFromFrame(frame);
    var img = stageImage();
    if (!thumb && img) {
      state.target = {
        kind: document.body.classList.contains('spot-view') ? 'spot' : 'photo',
        labelKey: document.body.classList.contains('spot-view') ? 'target_spot' : 'target_photo',
        frame: frame,
        thumb: img.currentSrc || img.getAttribute('src') || '',
      };
      downscaleElement(img);
      return;
    }
    state.target = { kind: thumb ? kind : 'none', labelKey: thumb ? labelKey : 'target_none', frame: frame, thumb: thumb };
  }

  function downscaleElement(img) {
    if (!img.naturalWidth || !engine()) return;
    var size = engine().downscaleDimensions(img.naturalWidth, img.naturalHeight, engine().LONG_EDGE);
    try {
      var canvas = document.createElement('canvas');
      canvas.width = size.width;
      canvas.height = size.height;
      canvas.getContext('2d').drawImage(img, 0, 0, size.width, size.height);
      var url = canvas.toDataURL('image/jpeg', 0.72);
      state.target.frame = { mimeType: 'image/jpeg', data: url.split(',')[1] };
      state.target.thumb = url;
      if (nodes) nodes.thumb.src = url;
    } catch (e) { /* 画像を読めないときはサムネイルの URL だけ残し、本文はテキストで聞く */ }
  }

  function openFrom(origin, opener, extra) {
    extra = extra || {};
    state = emptyState();
    state.origin = origin;
    state.tagTitle = extra.tagTitle || '';
    state.hookQuestion = origin === 'hook' ? (extra.question || '') : '';
    state.objectName = objectNameFor(origin, extra);
    state.demo = !!(previewMode ? true : (page() && page().isDemo && page().isDemo()));
    if (origin === 'hook' && typeof extra.tagIndex === 'number' && extra.tagIndex >= 0) state.tagIndex = extra.tagIndex;
    if (state.demo && !previewMode) state.demoSubject = shownDemoSample();
    // 登録スポットの判定は registeredText() と同じ条件（表示中の結果が source: 'registered'）
    var shownResult = !previewMode && page() && page().getResult ? page().getResult() : null;
    state.registered = !!(shownResult && shownResult.source === 'registered');
    state.targetCollapsed = !!(global.innerHeight && global.innerHeight <= 720);
    freezeTarget();
    if (nodes) nodes.input.value = '';
    openSheet(opener);
    if (origin === 'hook' && extra.question) {
      var p = page();
      var shown = shownResult;
      var entry = hookEntryFor({
        demo: state.demo,
        hookQuestion: extra.question,
        demoSubject: state.demoSubject,
        sampleId: shown && shown.sample_id,
        facilityId: !previewMode && p && p.facilityId ? p.facilityId() : '',
        tagIndex: state.tagIndex,
        tagTitle: state.tagTitle,
      }, lang());
      state.hookQuestion = entry.question || extra.question;
      state.hookFollow = entry.follow || [];
      submit(state.hookQuestion, { retry: false });
    }
  }

  async function submit(text, opts) {
    text = String(text || '').trim();
    if (!text || state.status === 'loading') return;
    lockObjectName((opts && opts.origin) || 'text', text);
    if (!previewMode && (!opts || !opts.retry) && userTurns().length === 0 && state.target && state.target.frame && state.target.frame.data) {
      state.status = 'loading';
      paintChrome();
      await downscaleCurrentFrame();
      if (state.status !== 'loading') return;
    }
    var retry = opts && opts.retry;
    var users = userTurns();
    var depth = retry && users.length ? users[users.length - 1].depth : users.length + 1;
    if (!retry && depth > DEPTH_MAX) {
      state.status = 'error';
      state.error = { code: 'DEPTH_CAP' };
      paintChrome();
      return;
    }
    var p = page();
    var demo = previewMode ? false : !!(p && p.isDemo && p.isDemo());
    var transport = global.CultureLensTransport;
    var proxy = transport && transport.mode && transport.mode() === 'proxy';
    if (!previewMode && !demo && !proxy && p && p.hasKey && !p.hasKey()) {
      if (!retry) state.turns.push({ role: 'user', text: text, depth: depth });
      state.status = 'error';
      state.error = { code: 'API_KEY_REQUIRED' };
      if (nodes) nodes.input.value = text;
      paintChrome();
      return;
    }
    if (!retry) state.turns.push({ role: 'user', text: text, depth: depth });
    state.status = 'loading';
    state.error = null;
    state.demo = demo || state.demo;
    paintChrome();
    if (previewMode) {
      state.status = 'idle';
      if (nodes) nodes.input.value = '';
      paintChrome();
      return;
    }
    try {
      var shown = p && p.getResult ? p.getResult() : null;
      if (demo && !state.demoSubject) state.demoSubject = engine().subjectFor(text, shown && shown.sample_id);
      var result = await engine().askAboutScene({
        question: text,
        lang: lang(),
        depth: depth,
        demo: demo,
        sampleId: demo ? (state.demoSubject || (shown && shown.sample_id) || '') : '',
        frame: depth < 2 && state.target ? state.target.frame : null,
        contextText: contextText(),
        registeredText: registeredText(),
        priorText: depth >= 2 ? priorText() : '',
        facilityId: p && p.facilityId ? p.facilityId() : '',
        objectName: state.objectName || '',
      });
      var next = nextChipsFor({
        depth: depth,
        follow: depth === 1 ? state.hookFollow : [],
        chips: result.chips,
        asked: askedTexts(),
        demo: demo || result.source === 'demo',
        subject: state.demoSubject || (shown && shown.sample_id) || '',
      });
      state.turns.push({
        role: 'assistant',
        depth: depth,
        answer: result.answer,
        answer_ja: result.answer_ja,
        answer_zh: result.answer_zh,
        answer_ko: result.answer_ko,
        chips: next.chips,
        chipsExhausted: next.exhausted,
        grounding: result.grounding,
        source: result.source,
      });
      if (depth === 1 && result.scene_note) state.sceneNote = result.scene_note;
      state.status = 'idle';
      state.demo = demo || result.source === 'demo';
      if (nodes) nodes.input.value = '';
    } catch (err) {
      state.status = 'error';
      state.error = err || { code: 'unknown' };
      if (nodes && !nodes.input.value) nodes.input.value = text;
    }
    paintChrome();
  }

  function downscaleCurrentFrame() {
    var frame = state.target && state.target.frame;
    if (!frame || !frame.data) return Promise.resolve();
    var url = 'data:' + (frame.mimeType || 'image/jpeg') + ';base64,' + frame.data;
    return new Promise(function (resolve) {
      var img = new Image();
      img.onload = function () {
        var size = engine().downscaleDimensions(img.naturalWidth, img.naturalHeight, engine().LONG_EDGE);
        if (size.scale === 1) { resolve(); return; }
        try {
          var canvas = document.createElement('canvas');
          canvas.width = size.width;
          canvas.height = size.height;
          canvas.getContext('2d').drawImage(img, 0, 0, size.width, size.height);
          var next = canvas.toDataURL('image/jpeg', 0.72);
          state.target.frame = { mimeType: 'image/jpeg', data: next.split(',')[1] };
          state.target.thumb = next;
        } catch (e) { /* 縮小できないときは、すでに長辺を抑えたフレームを送る */ }
        resolve();
      };
      img.onerror = function () { resolve(); };
      img.src = url;
    });
  }

  function retakeTarget() {
    lockObjectName('retake', state.hookQuestion || '');
    var p = page();
    if (p && p.hasStream && p.hasStream()) {
      freezeTarget();
      paintChrome();
      return;
    }
    var note = nodes.micNote;
    if (p && document.getElementById('btn-camera') && !p.hasStream()) {
      note.hidden = false;
      note.textContent = t('retake_hint');
      document.getElementById('btn-camera').focus();
      return;
    }
    freezeTarget();
    paintChrome();
  }

  function toggleMic() {
    var Rec = global.SpeechRecognition || global.webkitSpeechRecognition;
    if (!Rec) {
      nodes.micNote.hidden = false;
      nodes.micNote.textContent = t('mic_unsupported');
      return;
    }
    if (recognition) { stopMic(); return; }
    recognition = new Rec();
    recognition.lang = { ja: 'ja-JP', zh: 'zh-CN', ko: 'ko-KR' }[lang()] || 'en-US';
    recognition.interimResults = false;
    recognition.onresult = function (ev) {
      var said = ev.results && ev.results[0] && ev.results[0][0] && ev.results[0][0].transcript;
      if (said) nodes.input.value = said;
      stopMic();
    };
    recognition.onerror = function () {
      nodes.micNote.hidden = false;
      nodes.micNote.textContent = t('mic_error');
      stopMic();
    };
    try { recognition.start(); } catch (e) {
      nodes.micNote.hidden = false;
      nodes.micNote.textContent = t('mic_error');
      recognition = null;
    }
  }

  function stopMic() {
    if (!recognition) return;
    try { recognition.onresult = null; recognition.onerror = null; recognition.stop(); } catch (e) { /* すでに止まっている */ }
    recognition = null;
  }

  function sync() {
    if (sync.busy) return;
    if (!document.getElementById('stage') && !document.getElementById('tag-cards')) return;
    sync.busy = true;
    try { ensureSceneButton();
    ensureTagCardsPickable();
    ensureHookButton();
    if (state.open) paintChrome();
    } finally { sync.busy = false; }
  }

  /* ?lang=zh-CN / ko-KR / en-US / ja-JP なども ja/en/zh/ko に揃える。無い・不明なときは ja（従来どおり） */
  function normalizePreviewLang(value) {
    var base = String(value || '').trim().toLowerCase().split(/[-_]/)[0];
    return base === 'ja' || base === 'en' || base === 'zh' || base === 'ko' ? base : 'ja';
  }

  function preview(name) {
    previewMode = true;
    previewName = name || 'entry';
    previewLang = normalizePreviewLang(typeof location !== 'undefined' ? new URLSearchParams(location.search).get('lang') : '');
    state = emptyState();
    state.demo = true;
    state.target = {
      kind: 'spot',
      labelKey: 'target_spot',
      thumb: 'packs/media/demo-tempura-01/tendon.jpg',
      frame: null,
    };
    var tendonQ = 'なぜ天丼は、丼ひとつで食べるようになったのでしょうか？';
    var tendonA = engine().demoAnswer(tendonQ);
    var tareQ = '天丼のタレは、なぜ甘辛いのですか？';
    var tareA = engine().demoAnswer(tareQ);
    if (name === 'answer' || name === 'desktop') {
      state.origin = 'hook';
      state.open = true;
      state.turns = [
        { role: 'user', text: tendonQ, depth: 1 },
        assistantFrom(tendonA, 1, 'both'),
      ];
    } else if (name === 'drill') {
      state.origin = 'hook';
      state.objectName = '調味料ボトル';
      state.open = true;
      var longQ = 'このような空間では、これらの卓上調味料は一体どのような料理に合わせて使われるのだろうか？';
      state.turns = [
        { role: 'user', text: tendonQ, depth: 1 },
        assistantFrom(tendonA, 1, 'both'),
        { role: 'user', text: tareQ, depth: 2 },
        assistantFrom(tareA, 2),
        { role: 'user', text: longQ, depth: 3 },
        assistantFrom(engine().demoAnswer('これは用意していない自由入力です'), 3),
      ];
    } else if (name === 'empty') {
      state.origin = 'scene';
      state.open = true;
    } else if (name === 'loading') {
      state.origin = 'scene';
      state.open = true;
      state.status = 'loading';
      state.turns = [{ role: 'user', text: tendonQ, depth: 1 }];
    } else if (name === 'error') {
      state.origin = 'hook';
      state.open = true;
      state.status = 'error';
      state.error = { timeout: true, name: 'AbortError' };
      state.turns = [{ role: 'user', text: tendonQ, depth: 1 }];
    } else if (name === 'entries') {
      state.origin = 'scene';
      state.open = false;
    } else if (name === 'shop') {
      state.origin = 'hook';
      state.open = true;
      state.status = 'error';
      state.error = { code: 'SHOP_DAILY_CAP', scope: 'image_ask' };
      state.staffOpen = true;
      state.turns = [{ role: 'user', text: tendonQ, depth: 1 }];
    } else {
      state.open = false;
    }
    fillPreviewPage();
    bindTagPick();
    ensure();
    if (state.open) {
      nodes.sheet.hidden = false;
      document.body.classList.add('ask-open');
      if (name === 'shop' || name === 'error') nodes.input.value = state.turns[0].text;
    } else {
      nodes.sheet.hidden = true;
      document.body.classList.remove('ask-open');
    }
    paintChrome();
    sync();
    var photo = document.getElementById('photo');
    if (photo) {
      if (photo.complete) placeSceneButton();
      else photo.addEventListener('load', placeSceneButton);
    }
  }

  function assistantFrom(raw, depth, grounding) {
    var norm = engine().normalizeAskResult(raw, { hadRegistered: false, source: 'demo', lang: lang() });
    return {
      role: 'assistant',
      depth: depth,
      answer: norm.answer,
      answer_ja: norm.answer_ja,
      answer_zh: norm.answer_zh,
      answer_ko: norm.answer_ko,
      chips: norm.chips,
      grounding: grounding || norm.grounding,
      source: 'demo',
    };
  }

  function fillPreviewPage() {
    var cards = document.getElementById('tag-cards');
    var hook = document.getElementById('hook-text');
    if (cards && !cards.children.length && previewName === 'entries') {
      [
        ['紅葉の枝', 'カウンターに挿した赤い葉。'],
        ['クロッシェのかぼちゃ', '手編みのオレンジ色のかぼちゃ。'],
      ].forEach(function (row, i) {
        var card = el('div', 'tag-card');
        card.dataset.tagIndex = String(i);
        card.dataset.objectName = row[0];
        if (i === 1) card.classList.add('is-picked');
        var h = el('h3');
        h.textContent = row[0];
        var desc = el('p');
        desc.textContent = row[1];
        var whyL = el('p', 'why-label');
        whyL.textContent = 'なぜ大切か';
        var why = el('p', 'why');
        why.textContent = '季節の飾りとして、カウンターに置かれる。';
        card.append(h, desc, whyL, why);
        cards.appendChild(card);
      });
    } else if (cards && !cards.children.length) {
      var card = el('div', 'tag-card');
      var h = el('h3');
      h.textContent = '天丼';
      var desc = el('p');
      desc.textContent = '大海老2本と季節の野菜3種を揚げ、ご飯の上にのせて甘辛いタレをかけた丼。';
      var whyL = el('p', 'why-label');
      whyL.textContent = 'なぜ大切か';
      var why = el('p', 'why');
      why.textContent = '江戸時代、江戸で働く人のための「早く・安く・おいしく」食べられる一膳として広まりました。';
      card.append(h, desc, whyL, why);
      cards.appendChild(card);
    }
    if (hook && !hook.textContent) {
      hook.textContent = previewName === 'entries'
        ? 'この手編みのかぼちゃは、何でできていますか？'
        : 'なぜ天丼は、丼ひとつで食べるようになったのでしょうか？';
    }
    var gap = document.getElementById('gap-box');
    if (gap) gap.classList.remove('hidden');
    var photo = document.getElementById('photo');
    if (photo) photo.removeAttribute('hidden');
  }

  var proxyTranslateBusy = false;

  function bindProxyTranslate() {
    function intercept(e) {
      var transport = global.CultureLensTransport;
      if (!transport || transport.mode() !== 'proxy') return;
      var demo = document.getElementById('chk-demo');
      if (demo && demo.checked) return;
      e.preventDefault();
      e.stopImmediatePropagation();
      if (proxyTranslateBusy) return;
      runProxyTranslate();
    }
    ['btn-translate', 'btn-photo-translate', 'btn-ai-retry'].forEach(function (id) {
      var b = document.getElementById(id);
      if (b && !b.dataset.askProxy) {
        b.dataset.askProxy = '1';
        b.addEventListener('click', intercept, true);
      }
    });
  }

  function setTranslateStatus(phase, text) {
    var status = document.getElementById('status-chip');
    if (!status) return;
    if (phase) status.dataset.aiPhase = phase;
    else delete status.dataset.aiPhase;
    delete status.dataset.statusKey;
    status.textContent = text;
  }

  function proxyFailureText(err) {
    var code = err && err.code;
    if (code === 'NOT_CONFIGURED' || code === 'FACILITY_NOT_ALLOWED' || code === 'ORIGIN_NOT_ALLOWED') {
      return copy().line(lang(), 'not_ready');
    }
    var limit = copy().limitMessage(code, lang());
    if (limit) return limit.text;
    var F = global.CultureLensAiFailure;
    if (F) return F.describeAiFailure(err, lang()).title;
    return copy().line(lang(), 'not_ready');
  }

  async function runProxyTranslate() {
    if (proxyTranslateBusy) return;
    proxyTranslateBusy = true;
    var buttons = ['btn-translate', 'btn-photo-translate'].map(function (id) {
      return document.getElementById(id);
    }).filter(Boolean);
    var prevDisabled = buttons.map(function (b) { return b.disabled; });
    buttons.forEach(function (b) { b.disabled = true; });
    var p = page();
    if (p && p.hideAiFailure) p.hideAiFailure();
    var field = document.getElementById('transcript');
    var transcript = field ? field.value.trim() : '';
    var frame = null;
    if (p && p.captureTranslateFrame) frame = p.captureTranslateFrame();
    else if (p && p.photoMode && p.photoMode() && p.currentPhotoFrame && p.currentPhotoFrame()) frame = p.currentPhotoFrame();
    else if (p && p.hasStream && p.hasStream() && p.captureLive) frame = p.captureLive();
    var prompt = transcript;
    try {
      var mod = await import('./engine/translate-engine.js?v=20261208-5');
      if (mod && mod.buildPrompt) prompt = mod.buildPrompt(transcript, lang());
    } catch (e) { /* プロンプトが取れなければ質問文だけを送る */ }
    var parts = [{ text: prompt }];
    if (frame && frame.data) {
      parts.push({ inline_data: { mime_type: frame.mimeType || 'image/jpeg', data: frame.data } });
    }
    setTranslateStatus('translating', copy().line(lang(), 'status_translating'));
    try {
      var data = await global.CultureLensTransport.postProxy('translate', {
        facilityId: p && p.facilityId ? p.facilityId() : '',
        depth: 1,
      }, [{ role: 'user', parts: parts }]);
      var parsed = global.CultureLensTransport.parseGemini(data);
      if (p && p.showResult) p.showResult(parsed);
      if (p && p.noteTranslateSuccess) p.noteTranslateSuccess(parsed);
      setTranslateStatus('shown', copy().line(lang(), 'status_shown'));
    } catch (err) {
      if (p && p.noteTranslateFailure) p.noteTranslateFailure(err);
      setTranslateStatus('', proxyFailureText(err));
    } finally {
      proxyTranslateBusy = false;
      buttons.forEach(function (b, i) { b.disabled = prevDisabled[i]; });
    }
  }

  function watchResults() {
    if (!global.MutationObserver) return;
    var nodesToWatch = ['tag-cards', 'hook-text', 'gap-box', 'subtitle-bar', 'subtitle-extended'];
    nodesToWatch.forEach(function (id) {
      var node = document.getElementById(id);
      if (!node) return;
      var obs = new MutationObserver(function () { sync(); });
      obs.observe(node, { childList: true, subtree: true, characterData: true, attributes: true, attributeFilter: ['class'] });
    });
    var video = document.getElementById('camera');
    var photo = document.getElementById('photo');
    if (video) video.addEventListener('loadedmetadata', function () { sync(); });
    if (photo) {
      photo.addEventListener('load', function () { sync(); });
      new MutationObserver(function () { sync(); }).observe(photo, { attributes: true, attributeFilter: ['class', 'src'] });
    }
    ['btn-camera', 'btn-shutter', 'btn-photo-retake', 'btn-pick'].forEach(function (id) {
      var b = document.getElementById(id);
      if (b) b.addEventListener('click', function () { setTimeout(sync, 0); setTimeout(sync, 500); });
    });
    global.addEventListener('resize', placeSceneButton);
    if (global.ResizeObserver) {
      var stage = document.getElementById('stage');
      var bar = document.getElementById('subtitle-bar');
      if (stage) new ResizeObserver(placeSceneButton).observe(stage);
      if (bar) new ResizeObserver(placeSceneButton).observe(bar);
    }
  }

  function init() {
    document.addEventListener('keydown', onKey, true);
    if (document.body && document.body.hasAttribute('data-ask-preview')) return;
    ensure();
    bindTagPick();
    bindProxyTranslate();
    bindAskReport();
    watchResults();
    sync();
  }

  var api = { sync: sync, preview: preview, openFrom: openFrom, placeButton: placeSceneButton, resolveAskTarget: resolveAskTarget, seedChipsFor: seedChipsFor, hookEntryFor: hookEntryFor, nextChipsFor: nextChipsFor, sourceLabelFor: sourceLabelFor, demoSampleGuideFor: demoSampleGuideFor, DEMO_SAMPLE_DISH: DEMO_SAMPLE_DISH };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  global.CultureLensAsk = api;
  if (typeof document !== 'undefined') {
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
    else init();
  }
})(typeof window !== 'undefined' ? window : globalThis);
