/*
 * 블로그 글쓰기 화면 (/blog/write/)
 *
 * 앱스크립트 웹 앱(blog/apps-script.gs)에 ADMIN_KEY와 함께 요청하면, 웹 앱이 GitHub에 커밋한다.
 * - GitHub 토큰은 브라우저에 없다. 키(ADMIN_KEY)는 메모리에만 두고 저장하지 않는다.
 * - 사진은 브라우저에서 줄이고 다시 저장해 EXIF(GPS 등)를 없애며, 파일명은 난수로 만든다.
 * - 초안은 이 기기의 브라우저(localStorage)에 자동 저장된다. (키는 저장하지 않음)
 */
(function () {
  'use strict';

  var SCRIPT = document.currentScript;
  var DS = (SCRIPT && SCRIPT.dataset) || {};
  var ENDPOINT = DS.endpoint || '';
  var BASE = DS.baseurl || '';
  var root = document.getElementById('writer');
  if (!root || !ENDPOINT) return;

  var SLUG_RE = /^[a-z0-9][a-z0-9-]{0,80}$/;
  var ERR = {
    'unauthorized': '키가 올바르지 않습니다.',
    'locked': '키를 여러 번 틀려 잠시 잠겼습니다. 10분 뒤 다시 시도하세요.',
    'admin disabled': '앱스크립트에 ADMIN_KEY가 설정되지 않았습니다.',
    'GITHUB_TOKEN not set': '앱스크립트에 GITHUB_TOKEN이 설정되지 않았습니다.',
    'github auth failed': 'GitHub 토큰 권한 오류입니다. 토큰과 권한(Contents 읽기/쓰기)을 확인하세요.',
    'conflict': '같은 파일이 이미 있거나 다른 곳에서 먼저 수정되었습니다. 목록을 새로고침해 다시 불러오세요.',
    'not found': '파일을 찾을 수 없습니다.',
    'bad path': '파일 이름 형식이 올바르지 않습니다.',
    'bad content': '내용이 비었거나 너무 깁니다.',
    'bad image': '이미지를 올릴 수 없습니다. (형식 또는 용량)',
    'server error': '서버 오류입니다. 잠시 뒤 다시 시도하세요.'
  };

  /* ---------- 작은 도구 ---------- */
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
  function field(label, input, hint) {
    return el('label', { class: 'w-field' }, [
      el('span', { class: 'w-label', text: label }), input,
      hint ? el('span', { class: 'w-hint', text: hint }) : null
    ]);
  }
  function kstDate() { return new Date(Date.now() + 9 * 3600e3).toISOString().slice(0, 10); }
  function randId() { return Date.now().toString(36) + Math.random().toString(36).slice(2, 6); }
  function slugify(s) {
    return String(s || '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60);
  }
  var LS = {
    get: function (k) { try { return localStorage.getItem('bw.' + k); } catch (e) { return null; } },
    set: function (k, v) { try { localStorage.setItem('bw.' + k, v); } catch (e) {} },
    del: function (k) { try { localStorage.removeItem('bw.' + k); } catch (e) {} }
  };

  function api(payload) {
    // Content-Type을 지정하지 않아 text/plain으로 전송 → CORS 사전 요청 없이 Apps Script가 받는다.
    return fetch(ENDPOINT, { method: 'POST', body: JSON.stringify(payload) })
      .then(function (res) { return res.json(); })
      .then(function (j) {
        if (!j || !j.ok) {
          var e = new Error((j && j.error) || 'error');
          e.detail = j && j.detail;
          throw e;
        }
        return j;
      });
  }
  function errText(err) {
    var m = (err && err.message) || String(err);
    return ERR[m] || ('실패했습니다 (' + m + ')');
  }

  /* ---------- 마크다운 ↔ 글 ---------- */
  var KNOWN = /^(layout|title|tags|summary|last_modified_at)\s*:/;

  function unq(v) {
    v = String(v).trim();
    if (/^".*"$/.test(v)) { try { return JSON.parse(v); } catch (e) { /* 아래로 */ } }
    if (/^'.*'$/.test(v)) return v.slice(1, -1).replace(/''/g, "'");
    return v;
  }
  function parsePost(text) {
    var m = String(text).replace(/\r\n?/g, '\n').match(/^---\n([\s\S]*?)\n---\n?([\s\S]*)$/);
    var out = { title: '', tags: [], summary: '', extra: [], body: '' };
    if (!m) { out.body = String(text).trim(); return out; }
    m[1].split('\n').forEach(function (line) {
      var k = line.match(/^(\w+)\s*:\s*(.*)$/);
      if (!k || !KNOWN.test(line)) { if (line.trim()) out.extra.push(line); return; }
      if (k[1] === 'title') out.title = unq(k[2]);
      else if (k[1] === 'summary') out.summary = unq(k[2]);
      else if (k[1] === 'tags') {
        var v = k[2].trim();
        if (/^\[.*\]$/.test(v)) out.tags = v.slice(1, -1).split(',').map(unq).filter(Boolean);
        else if (v) out.tags = v.split(/\s+/).map(unq).filter(Boolean);
      }
    });
    out.body = m[2].replace(/^\n+/, '').replace(/\s+$/, '');
    return out;
  }
  function buildPost(f, editing) {
    var fm = ['---', 'layout: blog-post', 'title: ' + JSON.stringify(f.title)];
    if (f.tags.length) fm.push('tags: [' + f.tags.map(function (t) { return JSON.stringify(t); }).join(', ') + ']');
    if (f.summary) fm.push('summary: ' + JSON.stringify(f.summary));
    if (editing) fm.push('last_modified_at: ' + kstDate());
    (f.extra || []).forEach(function (l) { fm.push(l); });
    fm.push('---', '');
    return fm.join('\n') + '\n' + f.body.replace(/\r\n?/g, '\n').trim() + '\n';
  }

  /* ---------- 간이 미리보기 (실제 모양은 발행 뒤 사이트에서 확인) ---------- */
  function esc(s) { return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;'); }
  function inline(s) {
    s = esc(s).replace(/"/g, '&quot;');
    s = s.replace(/!\[([^\]]*)\]\(([^)\s]+)\)/g, function (m, a, u) {
      return /^(https?:\/\/|\/)/.test(u) ? '<img alt="' + a + '" src="' + u + '">' : m;
    });
    s = s.replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, function (m, a, u) {
      return /^(https?:\/\/|\/)/.test(u) ? '<a href="' + u + '" rel="nofollow noopener">' + a + '</a>' : m;
    });
    s = s.replace(/`([^`]+)`/g, '<code>$1</code>');
    s = s.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');
    s = s.replace(/\*([^*\s][^*]*)\*/g, '<em>$1</em>');
    return s;
  }
  function renderMd(src) {
    // Jekyll의 {{ '/경로' | relative_url }} 를 실제 경로로 바꿔 이미지가 미리보기에 보이게 한다.
    src = src.replace(/\{\{\s*'([^']+)'\s*\|\s*relative_url\s*\}\}/g, function (m, p) { return BASE + p; });
    var lines = src.replace(/\r\n?/g, '\n').split('\n'), html = '', i = 0, para = [];
    function flush() { if (para.length) { html += '<p>' + inline(para.join(' ')) + '</p>'; para = []; } }
    while (i < lines.length) {
      var ln = lines[i], m;
      if (/^```/.test(ln)) {
        flush(); var code = []; i++;
        while (i < lines.length && !/^```/.test(lines[i])) code.push(lines[i++]);
        html += '<pre><code>' + esc(code.join('\n')) + '</code></pre>'; i++; continue;
      }
      if ((m = ln.match(/^(#{1,4})\s+(.*)$/))) { flush(); html += '<h' + m[1].length + '>' + inline(m[2]) + '</h' + m[1].length + '>'; i++; continue; }
      if (/^\s*[-*]\s+/.test(ln)) {
        flush(); html += '<ul>';
        while (i < lines.length && /^\s*[-*]\s+/.test(lines[i])) html += '<li>' + inline(lines[i++].replace(/^\s*[-*]\s+/, '')) + '</li>';
        html += '</ul>'; continue;
      }
      if (/^\s*\d+\.\s+/.test(ln)) {
        flush(); html += '<ol>';
        while (i < lines.length && /^\s*\d+\.\s+/.test(lines[i])) html += '<li>' + inline(lines[i++].replace(/^\s*\d+\.\s+/, '')) + '</li>';
        html += '</ol>'; continue;
      }
      if (/^>\s?/.test(ln)) {
        flush(); var q = [];
        while (i < lines.length && /^>\s?/.test(lines[i])) q.push(lines[i++].replace(/^>\s?/, ''));
        html += '<blockquote>' + inline(q.join(' ')) + '</blockquote>'; continue;
      }
      if (!ln.trim()) { flush(); i++; continue; }
      para.push(ln); i++;
    }
    flush();
    return html;
  }

  /* ---------- 이미지: 줄이기 + 메타데이터 제거 ---------- */
  function processImage(file) {
    return createImageBitmap(file, { imageOrientation: 'from-image' }).then(function (bmp) {
      var scale = Math.min(1, 1600 / Math.max(bmp.width, bmp.height));
      var c = document.createElement('canvas');
      c.width = Math.max(1, Math.round(bmp.width * scale));
      c.height = Math.max(1, Math.round(bmp.height * scale));
      c.getContext('2d').drawImage(bmp, 0, 0, c.width, c.height); // 다시 그리면 EXIF/GPS는 사라진다
      if (bmp.close) bmp.close();
      function toBlob(type, q) { return new Promise(function (r) { c.toBlob(r, type, q); }); }
      return toBlob('image/webp', 0.82).then(function (b) {
        if (b && b.type === 'image/webp') return { blob: b, ext: 'webp' };
        return toBlob('image/jpeg', 0.85).then(function (j) { return { blob: j, ext: 'jpg' }; });
      });
    });
  }
  function blobToB64(blob) {
    return new Promise(function (resolve, reject) {
      var fr = new FileReader();
      fr.onload = function () { resolve(String(fr.result).split(',')[1] || ''); };
      fr.onerror = function () { reject(new Error('bad image')); };
      fr.readAsDataURL(blob);
    });
  }

  /* ---------- 화면 ---------- */
  var key = null;       // 메모리에만 보관
  var editing = null;   // { path, sha, extra } — 기존 글을 고치는 중이면

  var keyIn = el('input', { type: 'password', autocomplete: 'current-password', placeholder: '글쓴이 키 (ADMIN_KEY)', 'aria-label': '글쓴이 키' });
  var connectBtn = el('button', { type: 'button', text: '연결' });
  var loginMsg = el('p', { class: 'w-msg', role: 'status' });
  var login = el('div', { class: 'w-login' }, [
    el('p', { class: 'w-hint', text: '글쓴이 키를 입력하면 글을 쓰고 고칠 수 있습니다. 키는 이 탭의 메모리에만 있고 저장되지 않습니다.' }),
    el('div', { class: 'w-row' }, [keyIn, connectBtn]), loginMsg
  ]);

  var postSel = el('select', { 'aria-label': '글 선택' });
  var newBtn = el('button', { type: 'button', class: 'w-ghost', text: '새 글' });
  var outBtn = el('button', { type: 'button', class: 'w-ghost', text: '연결 끊기' });
  var bar = el('div', { class: 'w-row w-bar' }, [postSel, newBtn, outBtn]);

  var titleIn = el('input', { type: 'text', maxlength: '120', placeholder: '구체적인 제목' });
  var dateIn = el('input', { type: 'date' });
  var slugIn = el('input', { type: 'text', maxlength: '80', placeholder: 'my-first-post', autocapitalize: 'off', spellcheck: 'false' });
  var tagsIn = el('input', { type: 'text', placeholder: '일상, 기록' });
  var summaryIn = el('textarea', { rows: '2', maxlength: '300', placeholder: '이 글의 결론을 한두 문장으로 (검색·AI 요약에 쓰입니다)' });
  var bodyIn = el('textarea', { rows: '18', placeholder: '마크다운으로 본문을 쓰세요.', class: 'w-body' });

  var altIn = el('input', { type: 'text', placeholder: '사진 설명(대체 텍스트)', maxlength: '120' });
  var fileIn = el('input', { type: 'file', accept: 'image/*', class: 'w-file' });
  var imgMsg = el('span', { class: 'w-msg', role: 'status' });
  var imgRow = el('div', { class: 'w-row w-img' }, [altIn, fileIn, imgMsg]);

  var previewBtn = el('button', { type: 'button', class: 'w-ghost', text: '미리보기' });
  var publishBtn = el('button', { type: 'button', text: '발행' });
  var pubMsg = el('p', { class: 'w-msg', role: 'status' });
  var preview = el('div', { class: 'w-preview content', hidden: 'hidden' });

  var editor = el('div', { class: 'w-editor', hidden: 'hidden' }, [
    bar,
    field('제목', titleIn),
    el('div', { class: 'w-row w-2' }, [
      field('날짜', dateIn),
      field('주소(영문 소문자·숫자·-)', slugIn, '발행 후에는 바꿀 수 없습니다.')
    ]),
    field('태그(쉼표로 구분)', tagsIn),
    field('요약', summaryIn),
    field('본문', bodyIn),
    imgRow,
    el('div', { class: 'w-row' }, [previewBtn, publishBtn]),
    pubMsg, preview
  ]);

  root.appendChild(login);
  root.appendChild(editor);

  /* ---------- 상태 ---------- */
  function currentPath() {
    if (editing) return editing.path;
    return '_posts/' + dateIn.value + '-' + slugIn.value.trim() + '.md';
  }
  function postUrl(path) {
    var m = path.match(/^_posts\/(\d{4})-(\d{2})-\d{2}-(.+)\.md$/);
    return m ? BASE + '/blog/' + m[1] + '/' + m[2] + '/' + m[3] + '/' : BASE + '/blog/';
  }
  function setMode() {
    var isEdit = !!editing;
    slugIn.disabled = isEdit; dateIn.disabled = isEdit;
    publishBtn.textContent = isEdit ? '수정 저장' : '발행';
  }
  function blank() {
    editing = null;
    titleIn.value = ''; tagsIn.value = ''; summaryIn.value = ''; bodyIn.value = '';
    dateIn.value = kstDate(); slugIn.value = '';
    postSel.value = '';
    preview.hidden = true; pubMsg.textContent = '';
    setMode();
  }
  function fill(p) {
    titleIn.value = p.title; tagsIn.value = p.tags.join(', ');
    summaryIn.value = p.summary; bodyIn.value = p.body;
  }
  function readFields() {
    return {
      title: titleIn.value.trim(),
      tags: tagsIn.value.split(',').map(function (t) { return t.trim(); }).filter(Boolean),
      summary: summaryIn.value.trim().replace(/\s*\n\s*/g, ' '),
      body: bodyIn.value,
      extra: editing ? editing.extra : []
    };
  }

  /* ---------- 초안 자동 저장(새 글만) ---------- */
  var draftTimer = null;
  function saveDraft() {
    if (editing) return;
    clearTimeout(draftTimer);
    draftTimer = setTimeout(function () {
      var f = readFields();
      LS.set('draft', JSON.stringify({ title: f.title, tags: tagsIn.value, summary: f.summary, body: f.body, slug: slugIn.value }));
    }, 400);
  }
  [titleIn, tagsIn, summaryIn, bodyIn, slugIn].forEach(function (n) { n.addEventListener('input', saveDraft); });
  function restoreDraft() {
    var raw = LS.get('draft');
    if (!raw) return;
    try {
      var d = JSON.parse(raw);
      titleIn.value = d.title || ''; tagsIn.value = d.tags || ''; summaryIn.value = d.summary || '';
      bodyIn.value = d.body || ''; slugIn.value = d.slug || '';
    } catch (e) { /* 무시 */ }
  }

  /* ---------- 글 목록 ---------- */
  function loadList(selectPath) {
    return api({ action: 'list', key: key }).then(function (j) {
      postSel.textContent = '';
      postSel.appendChild(el('option', { value: '', text: '— 기존 글 불러오기 (' + j.posts.length + ') —' }));
      j.posts.forEach(function (p) { postSel.appendChild(el('option', { value: p.path, text: p.name.replace(/\.md$/, '') })); });
      if (selectPath) postSel.value = selectPath;
    });
  }

  /* ---------- 이벤트 ---------- */
  connectBtn.addEventListener('click', connect);
  keyIn.addEventListener('keydown', function (e) { if (e.key === 'Enter') { e.preventDefault(); connect(); } });
  function connect() {
    var k = keyIn.value;
    if (!k) { loginMsg.textContent = '키를 입력하세요.'; return; }
    connectBtn.disabled = true; loginMsg.textContent = '확인 중…';
    key = k;
    loadList().then(function () {
      keyIn.value = '';
      login.hidden = true; editor.hidden = false;
      blank(); restoreDraft();
    }).catch(function (err) {
      key = null;
      loginMsg.textContent = errText(err);
    }).then(function () { connectBtn.disabled = false; });
  }

  outBtn.addEventListener('click', function () {
    key = null; editing = null;
    editor.hidden = true; login.hidden = false; loginMsg.textContent = '';
  });

  newBtn.addEventListener('click', function () { blank(); restoreDraft(); });

  postSel.addEventListener('change', function () {
    var path = postSel.value;
    if (!path) { blank(); restoreDraft(); return; }
    pubMsg.textContent = '불러오는 중…';
    api({ action: 'get', key: key, path: path }).then(function (j) {
      var p = parsePost(j.content);
      editing = { path: j.path, sha: j.sha, extra: p.extra };
      var m = path.match(/^_posts\/(\d{4}-\d{2}-\d{2})-(.+)\.md$/);
      dateIn.value = m[1]; slugIn.value = m[2];
      fill(p); setMode(); preview.hidden = true; pubMsg.textContent = '';
    }).catch(function (err) { pubMsg.textContent = errText(err); });
  });

  fileIn.addEventListener('change', function () {
    var f = fileIn.files && fileIn.files[0];
    if (!f) return;
    imgMsg.textContent = '줄이는 중…';
    processImage(f).then(function (r) {
      if (!r.blob) throw new Error('bad image');
      imgMsg.textContent = '올리는 중…';
      var ym = kstDate().slice(0, 7);
      var name = 'img-' + randId() + '.' + r.ext;   // 원본 파일명은 쓰지 않는다
      var path = 'blog/assets/img/' + ym + '/' + name;
      return blobToB64(r.blob).then(function (b64) {
        return api({ action: 'image', key: key, path: path, b64: b64 });
      }).then(function () {
        var alt = altIn.value.trim().replace(/[\[\]\n]/g, ' ');
        var md = '![' + alt + "]({{ '/" + path.replace(/^blog\//, 'blog/') + "' | relative_url }})";
        var s = bodyIn.selectionStart == null ? bodyIn.value.length : bodyIn.selectionStart;
        bodyIn.value = bodyIn.value.slice(0, s) + '\n\n' + md + '\n\n' + bodyIn.value.slice(bodyIn.selectionEnd == null ? s : bodyIn.selectionEnd);
        altIn.value = ''; imgMsg.textContent = '사진을 넣었습니다.';
        saveDraft();
      });
    }).catch(function (err) {
      imgMsg.textContent = err && err.message === 'bad image' ? '이 사진은 올릴 수 없습니다.' : errText(err);
    }).then(function () { fileIn.value = ''; });
  });

  previewBtn.addEventListener('click', function () {
    if (!preview.hidden) { preview.hidden = true; previewBtn.textContent = '미리보기'; return; }
    var f = readFields();
    preview.innerHTML = '<h1>' + esc(f.title || '(제목 없음)') + '</h1>' +
      (f.summary ? '<p class="summary">' + esc(f.summary) + '</p>' : '') + renderMd(f.body);
    preview.hidden = false; previewBtn.textContent = '미리보기 닫기';
  });

  publishBtn.addEventListener('click', function () {
    var f = readFields();
    if (!f.title) { pubMsg.textContent = '제목을 입력하세요.'; titleIn.focus(); return; }
    if (!f.body.trim()) { pubMsg.textContent = '본문을 입력하세요.'; bodyIn.focus(); return; }
    if (!f.summary) { pubMsg.textContent = '요약을 입력하세요. (검색·AI 노출에 중요합니다)'; summaryIn.focus(); return; }
    if (!editing) {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(dateIn.value)) { pubMsg.textContent = '날짜를 확인하세요.'; return; }
      if (!slugIn.value.trim()) slugIn.value = slugify(f.title) || ('post-' + randId());
      slugIn.value = slugIn.value.trim().toLowerCase();
      if (!SLUG_RE.test(slugIn.value)) { pubMsg.textContent = '주소는 영문 소문자·숫자·하이픈만 쓸 수 있습니다.'; slugIn.focus(); return; }
    }
    var path = currentPath();
    publishBtn.disabled = true; pubMsg.textContent = '저장 중…';
    api({
      action: 'put', key: key, path: path, sha: editing ? editing.sha : undefined,
      content: buildPost(f, !!editing),
      message: (editing ? 'post(edit): ' : 'post: ') + f.title.slice(0, 60)
    }).then(function (j) {
      var wasNew = !editing;
      editing = { path: path, sha: j.sha, extra: f.extra };
      LS.del('draft');
      setMode();
      pubMsg.textContent = '';
      var a = el('a', { href: postUrl(path), target: '_blank', rel: 'noopener', text: postUrl(path) });
      pubMsg.appendChild(document.createTextNode((wasNew ? '발행했습니다. ' : '저장했습니다. ') + '1~2분 뒤 반영됩니다: '));
      pubMsg.appendChild(a);
      if (wasNew) loadList(path);
    }).catch(function (err) {
      pubMsg.textContent = errText(err) + (err && err.detail ? ' · ' + err.detail : '');
    }).then(function () { publishBtn.disabled = false; });
  });

  dateIn.value = kstDate();
  setMode();
})();
