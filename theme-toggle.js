/**
 * theme-toggle.js ― ヘッダーのライト／ダーク切り替えスイッチ（#btn-theme）の配線（2026-12-06）
 *
 * テーマの決定（優先順・保存・端末設定への追従）の正は index.html の head の最初のインラインスクリプト
 * （window.CLTheme）。ここは決め方を持たず、CLTheme.toggle() を呼んで、結果をボタンの状態に映すだけ。
 * - aria-pressed: ダーク中 true
 * - aria-label／title: 「いまの状態＋押したときの動作」（i18n.js の theme_aria_light／theme_aria_dark）
 * - 見せる絵と短いラベル（押した先のテーマ）は CSS が data-theme で選ぶ。ラベルの文面はここでも表示言語に合わせる
 * 表示言語の切り替え（main.js の setResultLang → <html lang>）は、main.js を触らずに <html> の lang の変化で拾う。
 * Node では module.exports（テスト用）、ブラウザでは window.CultureLensThemeToggle として公開する。
 */
(function (global) {
  'use strict';

  function uiLang(doc, i18n) {
    var root = doc.documentElement;
    var raw = (root && (root.getAttribute('lang') || root.getAttribute('data-ui-lang'))) || '';
    return (i18n && i18n.normalizeLang(raw)) || 'ja';
  }

  // ボタンの状態と文言を、いまのテーマと表示言語に合わせる
  function render(doc, theme, lang, i18n) {
    var btn = doc.getElementById('btn-theme');
    if (!btn || !i18n) return;
    var dark = theme === 'dark';
    var label = i18n.t(lang, dark ? 'theme_aria_dark' : 'theme_aria_light');
    btn.setAttribute('aria-pressed', dark ? 'true' : 'false');
    btn.setAttribute('aria-label', label);
    btn.setAttribute('title', label);
    var toDark = doc.getElementById('theme-label-to-dark');
    var toLight = doc.getElementById('theme-label-to-light');
    if (toDark) toDark.textContent = i18n.t(lang, 'theme_to_dark');
    if (toLight) toLight.textContent = i18n.t(lang, 'theme_to_light');
  }

  function init(win) {
    var doc = win.document;
    var theme = win.CLTheme;
    var i18n = win.CultureLensI18n;
    var btn = doc.getElementById('btn-theme');
    if (!btn || !theme) return null;
    function refresh() { render(doc, theme.get(), uiLang(doc, i18n), i18n); }
    btn.addEventListener('click', function () { theme.toggle(); });
    theme.onChange(refresh);
    if (typeof win.MutationObserver === 'function') {
      new win.MutationObserver(refresh).observe(doc.documentElement, { attributes: true, attributeFilter: ['lang'] });
    }
    refresh();
    return { refresh: refresh };
  }

  var api = { uiLang: uiLang, render: render, init: init };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  if (typeof window !== 'undefined') {
    global.CultureLensThemeToggle = api;
    init(window);
  }
})(typeof window !== 'undefined' ? window : globalThis);
