/**
 * AI の呼び方。既定は direct（いままでどおり、ブラウザから利用者のキーで Gemini を直接呼ぶ）。
 * proxy にすると拡張翻訳と質問の両方が workers/ask-proxy を経由する。
 *
 * 本番でプロキシにするときは、Worker をデプロイしたあとに mode と proxyBase を変える。
 * それまでは既存の挙動のまま。?ai=direct / ?ai=proxy は確認用の上書き（保存しない）。
 *
 * 画像はプロキシでは中継するだけで、保存もログもしない。その旨は画面の注記と Worker に書いてある。
 */
(function (global) {
  'use strict';

  var DEFAULTS = {
    mode: 'direct',
    proxyBase: '',
    // 誤り報告の受け口が kind:ask_answer を受理すると確認できるまで出さない。
    reportAnswers: false,
  };

  function queryMode() {
    if (typeof location === 'undefined') return null;
    try {
      var q = new URLSearchParams(location.search).get('ai');
      if (q === 'proxy' || q === 'direct') return q;
    } catch (e) { /* 古いブラウザではクエリ上書きを無視する */ }
    return null;
  }

  function current() {
    var mode = queryMode() || DEFAULTS.mode;
    return {
      mode: mode === 'proxy' ? 'proxy' : 'direct',
      proxyBase: DEFAULTS.proxyBase || '',
      reportAnswers: DEFAULTS.reportAnswers === true,
    };
  }

  var api = { DEFAULTS: DEFAULTS, current: current };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  global.CultureLensAiConfig = api;
})(typeof window !== 'undefined' ? window : globalThis);
