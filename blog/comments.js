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

  /* 표시 언어: <html lang>을 따른다(ko 기본 / ja / en / ru). 번역본 글 페이지는 그 언어로 나온다. */
  var LANG = String(document.documentElement.lang || 'ko').slice(0, 2);
  if (['ko', 'ja', 'en', 'ru'].indexOf(LANG) < 0) LANG = 'ko';
  var MSG = {
    ko: {
      comments: '댓글', loading: '댓글을 불러오는 중…', name: '이름(닉네임)', nameLabel: '이름',
      textPh: '댓글을 남겨 주세요', textLabel: '댓글 내용', keyPh: '글쓴이 키', keyLabel: '글쓴이 키', keySummary: '글쓴이 확인',
      submit: '댓글 남기기', hint: '로그인 없이 작성할 수 있습니다. 링크는 넣을 수 없고, 부적절한 댓글은 숨겨질 수 있습니다.',
      badge: '글쓴이', none: '아직 댓글이 없습니다.', loadFail: '댓글을 불러오지 못했습니다.',
      waitA: '', waitB: '초 뒤에 다시 작성할 수 있습니다.', saving: '저장 중…', done: '등록했습니다.', saveFail: '저장하지 못했습니다. 잠시 뒤 다시 시도하세요.',
      err: {
        'missing field': '이름과 내용을 입력하세요.',
        'too short': '내용이 너무 짧습니다.',
        'too fast': '너무 빨리 제출했습니다. 잠시 뒤 다시 시도하세요.',
        'links not allowed': '링크(주소)는 넣을 수 없습니다.',
        'too many requests': '요청이 많습니다. 잠시 뒤 다시 시도하세요.',
        'duplicate': '같은 내용을 이미 작성했습니다.'
      }
    },
    ja: {
      comments: 'コメント', loading: 'コメントを読み込み中…', name: '名前（ニックネーム）', nameLabel: '名前',
      textPh: 'コメントを残してください', textLabel: 'コメント内容', keyPh: '投稿者キー', keyLabel: '投稿者キー', keySummary: '投稿者の確認',
      submit: 'コメントする', hint: 'ログイン不要で書き込めます。リンクは入れられません。不適切なコメントは非表示になることがあります。',
      badge: '投稿者', none: 'まだコメントがありません。', loadFail: 'コメントを読み込めませんでした。',
      waitA: '', waitB: '秒後にもう一度書き込めます。', saving: '保存中…', done: '投稿しました。', saveFail: '保存できませんでした。しばらくしてからもう一度お試しください。',
      err: {
        'missing field': '名前と内容を入力してください。',
        'too short': '内容が短すぎます。',
        'too fast': '送信が早すぎます。しばらくしてからもう一度お試しください。',
        'links not allowed': 'リンク（URL）は入れられません。',
        'too many requests': 'リクエストが多すぎます。しばらくしてからもう一度お試しください。',
        'duplicate': '同じ内容をすでに投稿しています。'
      }
    },
    en: {
      comments: 'Comments', loading: 'Loading comments…', name: 'Name (nickname)', nameLabel: 'Name',
      textPh: 'Leave a comment', textLabel: 'Comment', keyPh: 'Author key', keyLabel: 'Author key', keySummary: 'Author verification',
      submit: 'Post comment', hint: 'No login required. Links are not allowed, and inappropriate comments may be hidden.',
      badge: 'Author', none: 'No comments yet.', loadFail: 'Could not load comments.',
      waitA: 'You can comment again in ', waitB: ' s.', saving: 'Saving…', done: 'Posted.', saveFail: 'Could not save. Please try again in a moment.',
      err: {
        'missing field': 'Please enter your name and a comment.',
        'too short': 'The comment is too short.',
        'too fast': 'Submitted too quickly. Please try again in a moment.',
        'links not allowed': 'Links (URLs) are not allowed.',
        'too many requests': 'Too many requests. Please try again in a moment.',
        'duplicate': 'You have already posted the same comment.'
      }
    },
    ru: {
      comments: 'Комментарии', loading: 'Загрузка комментариев…', name: 'Имя (никнейм)', nameLabel: 'Имя',
      textPh: 'Оставьте комментарий', textLabel: 'Комментарий', keyPh: 'Ключ автора', keyLabel: 'Ключ автора', keySummary: 'Подтверждение автора',
      submit: 'Отправить', hint: 'Входить в аккаунт не нужно. Ссылки запрещены, неуместные комментарии могут быть скрыты.',
      badge: 'Автор', none: 'Комментариев пока нет.', loadFail: 'Не удалось загрузить комментарии.',
      waitA: 'Следующий комментарий можно отправить через ', waitB: ' с.', saving: 'Сохранение…', done: 'Опубликовано.', saveFail: 'Не удалось сохранить. Попробуйте чуть позже.',
      err: {
        'missing field': 'Введите имя и текст комментария.',
        'too short': 'Комментарий слишком короткий.',
        'too fast': 'Слишком быстро. Попробуйте чуть позже.',
        'links not allowed': 'Ссылки (URL) запрещены.',
        'too many requests': 'Слишком много запросов. Попробуйте чуть позже.',
        'duplicate': 'Такой комментарий уже отправлен.'
      }
    }
  };
  var M = MSG[LANG];
  var ERR = M.err;
  var LOCALE = { ko: 'ko-KR', ja: 'ja-JP', en: 'en-US', ru: 'ru-RU' }[LANG];

  var COOLDOWN_MS = 30000;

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
      return d.toLocaleString(LOCALE, {
        timeZone: 'Asia/Seoul', year: 'numeric', month: '2-digit', day: '2-digit',
        hour: '2-digit', minute: '2-digit', hour12: false
      });
    } catch (e) { return d.toISOString().slice(0, 16).replace('T', ' '); }
  }

  /* ---------- DOM ---------- */
  var root = el('section', { id: 'comments', class: 'comments', 'aria-label': M.comments });
  var title = el('h2', { text: M.comments });
  var listEl = el('ul', { class: 'comment-list' });
  var statusEl = el('p', { class: 'comment-status', text: M.loading });

  var nameIn = el('input', { type: 'text', maxlength: '20', placeholder: M.name, autocomplete: 'nickname', required: 'required', 'aria-label': M.nameLabel });
  var textIn = el('textarea', { maxlength: '1000', rows: '4', placeholder: M.textPh, required: 'required', 'aria-label': M.textLabel });
  // 허니팟: 사람에게는 보이지 않고, 봇이 채우면 서버가 무시한다.
  var trap = el('input', { type: 'text', name: 'website', tabindex: '-1', autocomplete: 'off', 'aria-hidden': 'true', class: 'comment-trap' });
  var keyIn = el('input', { type: 'password', autocomplete: 'off', placeholder: M.keyPh, 'aria-label': M.keyLabel });
  var keyBox = el('details', { class: 'comment-key' }, [el('summary', { text: M.keySummary }), keyIn]);
  var submit = el('button', { type: 'submit', text: M.submit });
  var msg = el('span', { class: 'comment-msg', role: 'status' });
  var hint = el('p', { class: 'comment-hint', text: M.hint });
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
      r.official ? el('span', { class: 'comment-badge', text: M.badge }) : null,
      el('time', { text: fmt(r.time) })
    ]);
    var body = el('div', { class: 'comment-body', text: r.text });
    listEl.appendChild(el('li', { class: r.official ? 'is-official' : '' }, [head, body]));
  }

  function setCount(n) {
    title.textContent = n ? M.comments + ' ' + n : M.comments;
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
        statusEl.textContent = j.rows.length ? '' : M.none;
      })
      .catch(function (err) {
        if (window.console) console.error('[comments] load failed:', err);
        statusEl.textContent = M.loadFail;
      });
  }

  /* ---------- submit ---------- */
  form.addEventListener('submit', function (ev) {
    ev.preventDefault();
    msg.textContent = '';

    var last = Number(LS.get('last') || 0);
    var wait = COOLDOWN_MS - (Date.now() - last);
    if (wait > 0) { msg.textContent = M.waitA + Math.ceil(wait / 1000) + M.waitB; return; }

    var name = nameIn.value.trim();
    var text = textIn.value.trim();
    if (!name || !text) { msg.textContent = ERR['missing field']; return; }

    var payload = {
      post: POST, name: name, text: text,
      website: trap.value, t: Date.now() - openedAt,
      key: keyIn.value || undefined
    };

    submit.disabled = true;
    submit.textContent = M.saving;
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
        msg.textContent = M.done;
      })
      .catch(function (err) {
        var m = (err && err.message) || String(err);
        if (window.console) console.error('[comments] save failed:', err);
        msg.textContent = ERR[m] || M.saveFail;
      })
      .then(function () {
        submit.disabled = false;
        submit.textContent = M.submit;
      });
  });

  load();
})();
