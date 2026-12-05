/*
 * 언어 전환 보조 (한국어 기본 · 日本語 · English · Русский)
 *
 * - 헤더의 언어 링크를 누르면 선택을 이 브라우저에 기억한다(localStorage bl.lang).
 * - 기억된 언어가 있고 현재 글에 그 언어 번역본이 있으면 그쪽으로 이동한다(사람이 직접 고른 경우뿐이라 검색 로봇에는 영향이 없다).
 * - 기억된 언어가 없으면, 브라우저 언어가 다를 때 작은 안내 띠만 보여 준다(강제 이동 없음 = 검색엔진 권장 방식).
 * - 쿠키는 쓰지 않는다.
 */
(function () {
  'use strict';
  var KEY = 'bl.lang', DISMISS = 'bl.dismiss';
  var SUPPORTED = ['ko', 'ja', 'en', 'ru'];
  var BANNER = {
    ko: { text: '이 페이지는 한국어로도 볼 수 있어요.', go: '한국어로 보기' },
    ja: { text: 'このページは日本語でもお読みいただけます。', go: '日本語で見る' },
    en: { text: 'This page is also available in English.', go: 'View in English' },
    ru: { text: 'Эта страница доступна и на русском языке.', go: 'Читать по-русски' }
  };
  function ls(k, v) {
    try {
      if (v === undefined) return localStorage.getItem(k);
      localStorage.setItem(k, v);
    } catch (e) { return null; }
  }
  var cur = String(document.documentElement.lang || 'ko').slice(0, 2);
  var links = {};
  Array.prototype.forEach.call(document.querySelectorAll('.lang-switch a[data-l]'), function (a) {
    var l = a.getAttribute('data-l');
    links[l] = a;
    a.addEventListener('click', function () { ls(KEY, l); });
  });
  if (!links[cur]) return;

  var pref = ls(KEY);
  if (pref && links[pref] && pref !== cur) {
    if (links[pref].getAttribute('data-direct') === '1') {
      location.replace(links[pref].href);
    }
    return;
  }
  if (pref || ls(DISMISS)) return;

  var want = null;
  var langs = (navigator.languages && navigator.languages.length) ? navigator.languages : [navigator.language || ''];
  for (var i = 0; i < langs.length && !want; i++) {
    var c = String(langs[i]).toLowerCase().slice(0, 2);
    if (SUPPORTED.indexOf(c) >= 0) want = c;
  }
  if (!want || want === cur || !links[want]) return;

  var m = BANNER[want];
  var bar = document.createElement('div');
  bar.className = 'lang-banner';
  bar.setAttribute('lang', want);
  var span = document.createElement('span');
  span.textContent = m.text + ' ';
  var go = document.createElement('a');
  go.href = links[want].href;
  go.textContent = m.go;
  go.addEventListener('click', function () { ls(KEY, want); });
  var x = document.createElement('button');
  x.type = 'button';
  x.setAttribute('aria-label', 'close');
  x.textContent = '×';
  x.addEventListener('click', function () { ls(DISMISS, '1'); bar.remove(); });
  bar.appendChild(span); bar.appendChild(go); bar.appendChild(x);
  var wrap = document.querySelector('.lang-bar');
  if (wrap) wrap.parentNode.insertBefore(bar, wrap.nextSibling); else document.body.insertBefore(bar, document.body.firstChild);
})();
