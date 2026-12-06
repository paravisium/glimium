/**
 * FR + EN + langues majeures pour la forge — clé glimium.lang (comme l’app).
 */
(function (global) {
  var KEY = 'glimium.lang';
  var LANGS = [
    ['fr', 'FR'], ['en', 'EN'], ['es', 'ES'], ['pt', 'PT'], ['de', 'DE'], ['it', 'IT'],
    ['nl', 'NL'], ['pl', 'PL'], ['ru', 'RU'], ['uk', 'UK'], ['ar', 'AR'], ['tr', 'TR'],
    ['zh', '中文'], ['ja', '日本語'], ['ko', '한국어'], ['hi', 'HI'],
  ];
  var LANG_IDS = {};
  LANGS.forEach(function (p) { LANG_IDS[p[0]] = 1; });
  var RTL = { ar: 1 };

  function detect() {
    try {
      var v = localStorage.getItem(KEY);
      if (v && LANG_IDS[v]) return v;
    } catch (e) {}
    var langs = navigator.languages || [navigator.language || 'en'];
    for (var i = 0; i < langs.length; i++) {
      var b = String(langs[i]).slice(0, 2).toLowerCase();
      if (LANG_IDS[b]) return b;
    }
    return 'en';
  }

  function setLang(lang) {
    try { localStorage.setItem(KEY, lang); } catch (e) {}
    location.reload();
  }

  function fillSelect(sel, lang) {
    if (!sel) return;
    sel.innerHTML = '';
    LANGS.forEach(function (pair) {
      var o = document.createElement('option');
      o.value = pair[0];
      o.textContent = pair[1];
      if (pair[0] === lang) o.selected = true;
      sel.appendChild(o);
    });
    sel.onchange = function () { setLang(sel.value); };
  }

  function apply(dict) {
    var lang = detect();
    var d = dict[lang] || dict.en || dict.fr || {};
    var en = dict.en || {};
    var fr = dict.fr || {};
    function t(k) { return d[k] != null ? d[k] : (en[k] != null ? en[k] : (fr[k] != null ? fr[k] : k)); }

    document.documentElement.lang = lang;
    document.documentElement.dir = RTL[lang] ? 'rtl' : 'ltr';
    document.querySelectorAll('[data-i18n]').forEach(function (el) {
      el.textContent = t(el.getAttribute('data-i18n'));
    });
    document.querySelectorAll('[data-i18n-html]').forEach(function (el) {
      el.innerHTML = t(el.getAttribute('data-i18n-html'));
    });
    document.querySelectorAll('[data-i18n-content]').forEach(function (el) {
      el.setAttribute('content', t(el.getAttribute('data-i18n-content')));
    });
    var titleEl = document.querySelector('title');
    if (titleEl && d.title) titleEl.textContent = d.title;
    fillSelect(document.getElementById('lang-select'), lang);
    return lang;
  }

  global.ParavisiumI18n = { KEY: KEY, LANGS: LANGS, detect: detect, setLang: setLang, apply: apply, fillSelect: fillSelect };
})(window);
