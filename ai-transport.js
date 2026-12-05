/**
 * direct / proxy の出口。
 * direct は呼び出し側が渡した従来の関数をそのまま使う（拡張翻訳の現行経路）。
 * proxy は contents だけを Worker に渡す。API キーは付けない。画像バイトはログに出さない。
 */
(function (global) {
  'use strict';

  var SESSION_KEY = 'cl_ai_session';

  function mode() {
    var cfg = global.CultureLensAiConfig && global.CultureLensAiConfig.current();
    return cfg && cfg.mode === 'proxy' ? 'proxy' : 'direct';
  }

  function proxyBase() {
    var cfg = global.CultureLensAiConfig && global.CultureLensAiConfig.current();
    return (cfg && cfg.proxyBase ? String(cfg.proxyBase) : '').replace(/\/$/, '');
  }

  function sessionId() {
    try {
      var cur = sessionStorage.getItem(SESSION_KEY) || '';
      if (/^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/.test(cur)) return cur;
      var bytes = new Uint8Array(12);
      (global.crypto || crypto).getRandomValues(bytes);
      var id = 's';
      for (var i = 0; i < bytes.length; i++) id += bytes[i].toString(16).padStart(2, '0');
      sessionStorage.setItem(SESSION_KEY, id);
      return id;
    } catch (e) {
      return 's' + Math.random().toString(16).slice(2, 14);
    }
  }

  function fail(code, status, scope) {
    var err = new Error(code);
    err.code = code;
    if (typeof status === 'number') err.status = status;
    if (scope) err.scope = scope;
    if (code === 'TIMEOUT') err.timeout = true;
    return err;
  }

  /**
   * Gemini の generateContent 応答から JSON テキストを取り出す。
   * 本文はログに残さない。
   */
  function parseGemini(data) {
    var parts = data && data.candidates && data.candidates[0] && data.candidates[0].content && data.candidates[0].content.parts;
    var raw = parts && parts[0] && parts[0].text || '';
    if (!raw) {
      var err = fail('UPSTREAM', 502);
      throw err;
    }
    var parsed = JSON.parse(raw);
    parsed.source = 'gemini (proxy)';
    return parsed;
  }

  async function postProxy(route, meta, contents) {
    var base = proxyBase();
    if (!base) throw fail('NOT_CONFIGURED', 500);
    var facility = meta && meta.facilityId ? String(meta.facilityId).trim() : '';
    if (!/^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/.test(facility)) facility = '';
    var res = await fetch(base + '/' + route, {
      method: 'POST',
      credentials: 'omit',
      cache: 'no-store',
      headers: {
        'Content-Type': 'application/json',
        'X-CL-Session': sessionId(),
        'X-CL-Facility': facility,
        'X-CL-Depth': String((meta && meta.depth) || 1),
      },
      // 先頭キーは contents。Worker が maxOutputTokens を足す。キーは送らない。
      body: JSON.stringify({ contents: contents }),
    });
    var data = null;
    try { data = await res.json(); } catch (e) { data = null; }
    if (!res.ok) {
      var code = (data && data.error) || 'UPSTREAM';
      throw fail(code, (data && typeof data.upstreamStatus === 'number') ? data.upstreamStatus : res.status, data && data.scope);
    }
    return data;
  }

  async function extendedTranslate(opts) {
    if (mode() !== 'proxy') return opts.direct();
    var data = await postProxy('translate', { facilityId: opts.facilityId, depth: 1 }, opts.contents);
    return parseGemini(data);
  }

  var api = {
    mode: mode,
    proxyBase: proxyBase,
    sessionId: sessionId,
    postProxy: postProxy,
    parseGemini: parseGemini,
    extendedTranslate: extendedTranslate,
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  global.CultureLensTransport = api;
})(typeof window !== 'undefined' ? window : globalThis);
