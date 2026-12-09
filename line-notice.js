/**
 * line-notice.js ― LINEアプリ内ブラウザ用の案内帯
 *
 * Android の LINE アプリ内ブラウザ（UA に「Line/」）で開いたとき、まれに
 * 表示が崩れる報告がある（原因は未特定）。そこで、画面上部に小さな
 * 非ブロッキングの帯を出し、外部ブラウザで開くリンクを示す。
 *
 * 外部ブラウザで開く方法は LINE 公式の仕様（LINE Developers の
 * 「LINEのURLスキーム」文書）にある、URL へのクエリ openExternalBrowser=1
 * の付与による。外部ブラウザで開き直したURLには openExternalBrowser= が
 * 付くので、そのときは帯を出さない。
 *
 * - 帯はヘッダー（トップバー）の中の1行目に置く。カメラ映像・AR表示の上には重ねない。
 * - 閉じたことは sessionStorage に覚える。ストレージが使えない環境
 *   （getter が SecurityError を投げる等）でも帯の表示と閉じるは動く。
 * - main.js より前に、独立して動く（main.js が止まっても帯は出る）。
 *
 * 判定とURL組み立ては純粋関数で、Node では module.exports する
 * （facility-context.js と同じ形）。
 */
(function (global) {
  'use strict';

  var DISMISS_KEY = 'cl_line_notice_dismissed';

  /** UA が LINE アプリ内ブラウザか、かつ URL に openExternalBrowser= が無いか */
  function shouldShow(ua, href) {
    if (!/\bLine\//i.test(String(ua || ''))) return false;
    return !/[?&]openExternalBrowser=/.test(String(href || '').split('#')[0]);
  }

  /** 現在のURLに openExternalBrowser=1 を付ける（クエリがあれば &、無ければ ?。ハッシュは保つ） */
  function externalUrl(href) {
    var s = String(href || '');
    var i = s.indexOf('#');
    var base = i >= 0 ? s.slice(0, i) : s;
    var hash = i >= 0 ? s.slice(i) : '';
    var sep = base.indexOf('?') >= 0 ? (/[?&]$/.test(base) ? '' : '&') : '?';
    return base + sep + 'openExternalBrowser=1' + hash;
  }

  function sessionStore() {
    try { return global.sessionStorage || null; } catch (e) { return null; }
  }
  function isDismissed() {
    try { var s = sessionStore(); return !!(s && s.getItem(DISMISS_KEY) === '1'); } catch (e) { return false; }
  }
  function rememberDismissed() {
    try { var s = sessionStore(); if (s) s.setItem(DISMISS_KEY, '1'); } catch (e) { /* 覚えられなくても閉じる */ }
  }

  function uiLang() {
    try {
      if (global.CultureLensUiBoot && global.CultureLensUiBoot.currentUiLang) return global.CultureLensUiBoot.currentUiLang();
    } catch (e) { /* 既定へ */ }
    return 'ja';
  }
  function text(lang, key, fallback) {
    try { return global.CultureLensI18n ? global.CultureLensI18n.t(lang, key) : fallback; } catch (e) { return fallback; }
  }

  function mount() {
    var doc = global.document;
    if (!doc || !doc.body || doc.getElementById('line-notice')) return;
    var lang = uiLang();
    var bar = doc.createElement('div');
    bar.id = 'line-notice';
    bar.setAttribute('role', 'note');
    var msg = doc.createElement('span');
    msg.className = 'line-notice-text';
    msg.textContent = text(lang, 'line_notice_text', 'うまく表示されないときは、ブラウザで開いてください');
    var link = doc.createElement('a');
    link.className = 'line-notice-open';
    link.href = externalUrl(global.location.href);
    link.textContent = text(lang, 'line_notice_open', 'ブラウザで開く');
    var close = doc.createElement('button');
    close.type = 'button';
    close.className = 'line-notice-close';
    close.setAttribute('aria-label', text(lang, 'line_notice_close', '閉じる'));
    close.textContent = '×';
    var top = doc.querySelector('header.topbar');
    close.addEventListener('click', function () {
      rememberDismissed();
      if (bar.parentNode) bar.parentNode.removeChild(bar);
      if (top) top.classList.remove('has-line-notice');
    });
    bar.appendChild(msg);
    bar.appendChild(link);
    bar.appendChild(close);
    // スティッキーなヘッダー（トップバー）の1行目に入れる。スポット表示時の自動スクロール
    // （main.js の playSpotSwitchMotion）で画面外に流れないようにするため。ヘッダーの高さに
    // 含まれるので、その計算（barH）もそのまま合う。ヘッダーが無ければ body の先頭
    if (top) {
      top.classList.add('has-line-notice');
      top.insertBefore(bar, top.firstChild);
    } else {
      doc.body.insertBefore(bar, doc.body.firstChild);
    }
  }

  function boot() {
    try {
      var ua = global.navigator ? global.navigator.userAgent : '';
      var href = global.location ? global.location.href : '';
      if (!shouldShow(ua, href) || isDismissed()) return;
      if (global.document.readyState === 'loading') global.document.addEventListener('DOMContentLoaded', mount);
      else mount();
    } catch (e) { /* 案内帯は補助。失敗しても本体の動作に影響させない */ }
  }

  var api = { DISMISS_KEY: DISMISS_KEY, shouldShow: shouldShow, externalUrl: externalUrl };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  global.CultureLensLineNotice = api;
  if (typeof global.document !== 'undefined') boot();
})(typeof window !== 'undefined' ? window : globalThis);
