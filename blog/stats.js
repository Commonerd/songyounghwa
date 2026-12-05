/*
 * 조회수·댓글수·인기글 (로그인 없음)
 *
 * - 글 목록(blog/index.html): 각 글 옆에 조회수·댓글수, 위쪽에 인기글 TOP 5.
 * - 글 페이지(blog-post 레이아웃): 방문을 한 번 세고(브라우저당 글마다 24시간에 한 번) 제목 아래에 표시.
 * - 저장소는 구글시트(앱스크립트 blog/apps-script.gs의 views 탭). 쿠키·IP는 저장하지 않는다.
 * - 인기 점수 = 조회수 + 댓글수 × 5
 * - 검색엔진은 이 값을 읽지 못한다(JS로 채움). 본문 SEO에는 영향이 없다.
 */
(function () {
  'use strict';

  var SCRIPT = document.currentScript;
  var DS = (SCRIPT && SCRIPT.dataset) || {};
  var ENDPOINT = DS.endpoint || '';
  var POST = DS.post || '';          // 글 페이지에서만 값이 있다
  if (!ENDPOINT) return;

  var COMMENT_WEIGHT = 5;
  var TOP_N = 5;
  var DAY = 24 * 3600 * 1000;

  function ls(k, v) {
    try {
      if (v === undefined) return localStorage.getItem(k);
      localStorage.setItem(k, v);
    } catch (e) { return null; }
  }
  function ss(k, v) {
    try {
      if (v === undefined) return sessionStorage.getItem(k);
      sessionStorage.setItem(k, v);
    } catch (e) { return null; }
  }
  function el(tag, cls, text) {
    var n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text != null) n.textContent = text;
    return n;
  }
  // 표시 언어: <html lang>을 따른다(ko 기본 / ja / en / ru)
  var LANG = String(document.documentElement.lang || 'ko').slice(0, 2);
  var TXT = {
    ko: { views: '조회 ', comments: '댓글 ', popular: '인기 글', locale: 'ko-KR' },
    ja: { views: '閲覧 ', comments: 'コメント ', popular: '人気の記事', locale: 'ja-JP' },
    en: { views: 'Views ', comments: 'Comments ', popular: 'Popular posts', locale: 'en-US' },
    ru: { views: 'Просмотры ', comments: 'Комментарии ', popular: 'Популярное', locale: 'ru-RU' }
  }[LANG] || { views: '조회 ', comments: '댓글 ', popular: '인기 글', locale: 'ko-KR' };
  function num(n) { return Number(n || 0).toLocaleString(TXT.locale); }
  function label(s) { return TXT.views + num(s.v) + ' · ' + TXT.comments + num(s.c); }

  /* ---------- 통계 가져오기 (1분 캐시) ---------- */
  function loadStats() {
    var c = ss('bs.stats');
    if (c) {
      try {
        var o = JSON.parse(c);
        if (Date.now() - o.t < 60000) return Promise.resolve(o.d);
      } catch (e) { /* 무시 */ }
    }
    return fetch(ENDPOINT + '?stats=1')
      .then(function (r) { if (!r.ok) throw new Error('HTTP ' + r.status); return r.json(); })
      .then(function (j) {
        if (!j || !j.ok) throw new Error('bad response');
        ss('bs.stats', JSON.stringify({ t: Date.now(), d: j.stats }));
        return j.stats;
      });
  }

  /* ---------- 글 페이지: 조회 한 번 세기 ---------- */
  function ping() {
    if (!POST) return false;
    if (ls('bw.key')) return false;   // 글쓴이가 이 기기에 키를 저장해 두었다면 내 조회는 세지 않는다
    var k = 'bv.' + POST, last = Number(ls(k) || 0);
    if (Date.now() - last < DAY) return false;
    ls(k, String(Date.now()));
    try {
      // text/plain → CORS 사전 요청 없음
      fetch(ENDPOINT, { method: 'POST', body: JSON.stringify({ action: 'view', post: POST }), keepalive: true })
        .then(function () { try { sessionStorage.removeItem('bs.stats'); } catch (e) { /* 무시 */ } });
    } catch (e) { return false; }
    return true;
  }

  /* ---------- 화면 ---------- */
  function paintPost(stats, pinged) {
    var meta = document.querySelector('.post .meta');
    if (!meta) return;
    var s = stats[POST] || { v: 0, c: 0 };
    var v = Math.max(s.v, pinged ? 1 : 0);
    var span = el('span', 'stat', label({ v: v, c: s.c }));
    meta.appendChild(document.createTextNode(' · '));
    meta.appendChild(span);
  }

  function paintList(stats) {
    var items = document.querySelectorAll('.post-list li[data-post]');
    Array.prototype.forEach.call(items, function (li) {
      var s = stats[li.getAttribute('data-post')] || { v: 0, c: 0 };
      var meta = li.querySelector('.item-meta') || li;
      meta.appendChild(el('span', 'stat', label(s)));
    });
  }

  function paintPopular(stats) {
    var box = document.getElementById('popular');
    var idxEl = document.getElementById('post-index');
    if (!box || !idxEl) return;
    var posts;
    try { posts = JSON.parse(idxEl.textContent); } catch (e) { return; }
    var ranked = posts.map(function (p) {
      var s = stats[p.u] || { v: 0, c: 0 };
      return { p: p, s: s, score: s.v + s.c * COMMENT_WEIGHT };
    }).filter(function (r) { return r.score > 0; })
      .sort(function (a, b) { return b.score - a.score; })
      .slice(0, TOP_N);
    if (!ranked.length) return;

    var base = box.getAttribute('data-base') || '';
    var ol = el('ol', 'popular-list');
    ranked.forEach(function (r, i) {
      var li = el('li');
      li.appendChild(el('span', 'rank', String(i + 1)));
      var a = el('a', null, r.p.t);
      a.href = base + (r.p.h || r.p.u);
      li.appendChild(a);
      li.appendChild(el('span', 'stat', label(r.s)));
      ol.appendChild(li);
    });
    box.appendChild(el('h2', null, TXT.popular));
    box.appendChild(ol);
    box.hidden = false;
  }

  // 통계 응답이 정상일 때만(= 앱스크립트가 새 버전일 때만) 조회를 센다. 옛 버전에 보내면 글쓴이 키 오류로 집계될 수 있다.
  loadStats().then(function (stats) {
    var pinged = ping();
    if (POST) paintPost(stats, pinged);
    paintList(stats);
    paintPopular(stats);
  }).catch(function (err) {
    if (window.console) console.error('[stats] load failed:', err);
  });
})();
