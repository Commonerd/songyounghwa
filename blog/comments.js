/*
 * 블로그 댓글 위젯 (로그인 없음)
 *
 * 글 레이아웃에서 한 줄로 불러온다:
 *   <script src=".../blog/comments.js" data-post="글ID" data-endpoint="앱스크립트 웹 앱 URL" defer></script>
 *
 * - 저장소: 구글시트 + Apps Script 웹 앱 (blog/apps-script.gs)
 * - 댓글 내용은 textContent로만 넣는다(HTML 실행 없음). 링크는 서버에서 막는다.
 * - data-endpoint가 비어 있으면 아무것도 그리지 않는다.
 */
(function () {
  'use strict';

  var SCRIPT = document.currentScript;
  var DS = (SCRIPT && SCRIPT.dataset) || {};
  var ENDPOINT = DS.endpoint || '';
  var POST = DS.post || location.pathname;
  if (!ENDPOINT) return;

  var COOLDOWN_MS = 30000;
  var ERR = {
    'missing field': '이름과 내용을 입력하세요.',
    'too short': '내용이 너무 짧습니다.',
    'too fast': '너무 빨리 제출했습니다. 잠시 뒤 다시 시도하세요.',
    'links not allowed': '링크(주소)는 넣을 수 없습니다.',
    'too many requests': '요청이 많습니다. 잠시 뒤 다시 시도하세요.',
    'duplicate': '같은 내용을 이미 작성했습니다.'
  };

  var LS = {
    get: function (k) { try { return localStorage.getItem('bc.' + k); } catch (e) { return null; } },
    set: function (k, v) { try { localStorage.setItem('bc.' + k, v); } catch (e) {} }
  };

  function el(tag, props, children) {
    var n = document.createElement(tag);
    if (props) Object.keys(props).forEach(function (k) {
      if (k === 'class') n.className = props[k];
      else if (k === 'text') n.textContent = props[k];
      else n.setAttribute(k, props[k]);
    });
    (children || []).forEach(function (c) { if (c) n.appendChild(c); });
    return n;
  }

  function fmt(iso) {
    var d = new Date(iso);
    if (isNaN(d)) return '';
    try {
      return d.toLocaleString('ko-KR', {
        timeZone: 'Asia/Seoul', year: 'numeric', month: '2-digit', day: '2-digit',
        hour: '2-digit', minute: '2-digit', hour12: false
      });
    } catch (e) { return d.toISOString().slice(0, 16).replace('T', ' '); }
  }

  /* ---------- DOM ---------- */
  var root = el('section', { id: 'comments', class: 'comments', 'aria-label': '댓글' });
  var title = el('h2', { text: '댓글' });
  var listEl = el('ul', { class: 'comment-list' });
  var statusEl = el('p', { class: 'comment-status', text: '댓글을 불러오는 중…' });

  var nameIn = el('input', { type: 'text', maxlength: '20', placeholder: '이름(닉네임)', autocomplete: 'nickname', required: 'required', 'aria-label': '이름' });
  var textIn = el('textarea', { maxlength: '1000', rows: '4', placeholder: '댓글을 남겨 주세요', required: 'required', 'aria-label': '댓글 내용' });
  // 허니팟: 사람에게는 보이지 않고, 봇이 채우면 서버가 무시한다.
  var trap = el('input', { type: 'text', name: 'website', tabindex: '-1', autocomplete: 'off', 'aria-hidden': 'true', class: 'comment-trap' });
  var keyIn = el('input', { type: 'password', autocomplete: 'off', placeholder: '글쓴이 키', 'aria-label': '글쓴이 키' });
  var keyBox = el('details', { class: 'comment-key' }, [el('summary', { text: '글쓴이 확인' }), keyIn]);
  var submit = el('button', { type: 'submit', text: '댓글 남기기' });
  var msg = el('span', { class: 'comment-msg', role: 'status' });
  var hint = el('p', { class: 'comment-hint', text: '로그인 없이 작성할 수 있습니다. 링크는 넣을 수 없고, 부적절한 댓글은 숨겨질 수 있습니다.' });
  var form = el('form', { class: 'comment-form' }, [
    nameIn, textIn, trap, keyBox,
    el('div', { class: 'comment-actions' }, [submit, msg]),
    hint
  ]);

  root.appendChild(title);
  root.appendChild(statusEl);
  root.appendChild(listEl);
  root.appendChild(form);

  var anchor = document.querySelector('.back');
  if (anchor && anchor.parentNode) anchor.parentNode.insertBefore(root, anchor);
  else (document.querySelector('main') || document.body).appendChild(root);

  var savedName = LS.get('name');
  if (savedName) nameIn.value = savedName;
  var openedAt = Date.now();

  function addItem(r) {
    var head = el('div', { class: 'comment-head' }, [
      el('strong', { text: r.name }),
      r.official ? el('span', { class: 'comment-badge', text: '글쓴이' }) : null,
      el('time', { text: fmt(r.time) })
    ]);
    var body = el('div', { class: 'comment-body', text: r.text });
    listEl.appendChild(el('li', { class: r.official ? 'is-official' : '' }, [head, body]));
  }

  function setCount(n) {
    title.textContent = n ? '댓글 ' + n : '댓글';
  }

  /* ---------- load ---------- */
  function load() {
    fetch(ENDPOINT + '?post=' + encodeURIComponent(POST))
      .then(function (res) {
        if (!res.ok) throw new Error('HTTP ' + res.status);
        return res.text();
      })
      .then(function (txt) {
        var j;
        try { j = JSON.parse(txt); } catch (e) { throw new Error('not JSON'); }
        if (!j || !j.ok) throw new Error((j && j.error) || 'bad response');
        listEl.textContent = '';
        j.rows.forEach(addItem);
        setCount(j.rows.length);
        statusEl.textContent = j.rows.length ? '' : '아직 댓글이 없습니다.';
      })
      .catch(function (err) {
        if (window.console) console.error('[comments] load failed:', err);
        statusEl.textContent = '댓글을 불러오지 못했습니다.';
      });
  }

  /* ---------- submit ---------- */
  form.addEventListener('submit', function (ev) {
    ev.preventDefault();
    msg.textContent = '';

    var last = Number(LS.get('last') || 0);
    var wait = COOLDOWN_MS - (Date.now() - last);
    if (wait > 0) { msg.textContent = Math.ceil(wait / 1000) + '초 뒤에 다시 작성할 수 있습니다.'; return; }

    var name = nameIn.value.trim();
    var text = textIn.value.trim();
    if (!name || !text) { msg.textContent = ERR['missing field']; return; }

    var payload = {
      post: POST, name: name, text: text,
      website: trap.value, t: Date.now() - openedAt,
      key: keyIn.value || undefined
    };

    submit.disabled = true;
    submit.textContent = '저장 중…';
    // Content-Type을 지정하지 않아 text/plain으로 전송 → CORS 사전 요청 없이 Apps Script가 받는다.
    fetch(ENDPOINT, { method: 'POST', body: JSON.stringify(payload) })
      .then(function (res) { return res.json(); })
      .then(function (j) {
        if (!j || !j.ok) throw new Error((j && j.error) || 'error');
        LS.set('name', name);
        LS.set('last', String(Date.now()));
        addItem({ name: name, text: text, time: new Date().toISOString(), official: !!j.official });
        statusEl.textContent = '';
        setCount(listEl.children.length);
        textIn.value = '';
        keyIn.value = '';
        openedAt = Date.now();
        msg.textContent = '등록했습니다.';
      })
      .catch(function (err) {
        var m = (err && err.message) || String(err);
        if (window.console) console.error('[comments] save failed:', err);
        msg.textContent = ERR[m] || '저장하지 못했습니다. 잠시 뒤 다시 시도하세요.';
      })
      .then(function () {
        submit.disabled = false;
        submit.textContent = '댓글 남기기';
      });
  });

  load();
})();
