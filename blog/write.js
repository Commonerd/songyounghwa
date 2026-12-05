/*
 * 블로그 글쓰기 화면 (/blog/write/)
 *
 * 앱스크립트 웹 앱(blog/apps-script.gs)에 ADMIN_KEY와 함께 요청하면, 웹 앱이 GitHub에 커밋한다.
 * - GitHub 토큰은 브라우저에 없다. 키(ADMIN_KEY)는 '이 기기에서 기억하기'를 켠 경우에만 이 브라우저(localStorage)에
 *   60일간 저장한다. 끄면 메모리에만 둔다. '연결 끊기'를 누르면 저장된 키를 지운다.
 * - 쓰는 동안 오른쪽에 실시간 미리보기. 미리보기를 누르면 해당 문단으로 이동한다.
 * - 사진: 버튼, 끌어놓기, 붙여넣기. 브라우저에서 줄이고 다시 저장해 EXIF(GPS 등)를 없애고, 파일명은 난수.
 *   올린 사진은 배포 전에도 미리보기에 바로 보인다(브라우저가 들고 있는 사본 사용).
 * - 초안은 이 기기의 브라우저(localStorage)에 자동 저장된다.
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

  /* ====================== 작은 도구 ====================== */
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
  function field(label, input, extra) {
    return el('label', { class: 'w-field' }, [el('span', { class: 'w-label', text: label }), input, extra]);
  }
  function kstDate() { return new Date(Date.now() + 9 * 3600e3).toISOString().slice(0, 10); }
  function kstTime() { return new Date(Date.now() + 9 * 3600e3).toISOString().slice(11, 16); }
  function randId() { return Date.now().toString(36) + Math.random().toString(36).slice(2, 6); }
  function slugify(s) {
    return String(s || '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60);
  }
  function esc(s) { return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;'); }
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
    if (m === 'Failed to fetch' || m === 'Load failed') {
      return '서버에 연결하지 못했습니다. 확장 프로그램(CORS·광고 차단)이나 네트워크를 확인하세요.';
    }
    return ERR[m] || ('실패했습니다 (' + m + ')');
  }

  /* ====================== 마크다운 ↔ 글 ====================== */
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
  function buildPost(f, isEdit) {
    var fm = ['---', 'layout: blog-post', 'title: ' + JSON.stringify(f.title)];
    if (f.tags.length) fm.push('tags: [' + f.tags.map(function (t) { return JSON.stringify(t); }).join(', ') + ']');
    if (f.summary) fm.push('summary: ' + JSON.stringify(f.summary));
    if (isEdit) fm.push('last_modified_at: ' + kstDate());
    (f.extra || []).forEach(function (l) { fm.push(l); });
    fm.push('---', '');
    return fm.join('\n') + '\n' + f.body.replace(/\r\n?/g, '\n').trim() + '\n';
  }

  /* ====================== 미리보기 렌더러 ======================
   * 간이 렌더러다. 실제 모양은 발행 뒤 사이트에서 확인한다. 원문 HTML은 안전을 위해 글자 그대로 보인다.
   * 각 블록에 data-line(원문 줄 번호)을 달아, 미리보기 ↔ 원문 이동에 쓴다. */
  var localImgs = {};   // '/blog/assets/img/…' → blob: 주소 (방금 올려 아직 배포 전인 사진)

  function inline(s) {
    s = esc(s).replace(/"/g, '&quot;');
    s = s.replace(/!\[([^\]]*)\]\(([^)\s]+)\)/g, function (m, a, u) {
      if (u.indexOf('#up-') === 0) return '<span class="w-uploading">사진 올리는 중…</span>';
      return /^(https?:\/\/|\/|blob:)/.test(u) ? '<img alt="' + a + '" src="' + u + '">' : m;
    });
    s = s.replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, function (m, a, u) {
      return /^(https?:\/\/|\/|#|mailto:)/.test(u) ? '<a href="' + u + '" rel="nofollow noopener">' + a + '</a>' : m;
    });
    s = s.replace(/`([^`]+)`/g, '<code>$1</code>');
    s = s.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');
    s = s.replace(/~~([^~]+)~~/g, '<del>$1</del>');
    s = s.replace(/\*([^*\s][^*]*)\*/g, '<em>$1</em>');
    return s;
  }
  function splitRow(l) {
    l = l.trim().replace(/^\|/, '').replace(/\|$/, '');
    return l.split('|').map(function (c) { return c.trim(); });
  }
  function renderMd(src) {
    // Jekyll의 {{ '/경로' | relative_url }} 를 실제 주소로: 방금 올린 사진은 브라우저 사본, 아니면 사이트 경로
    src = src.replace(/\{\{\s*'([^']+)'\s*\|\s*relative_url\s*\}\}/g, function (m, p) { return localImgs[p] || (BASE + p); });
    var lines = src.replace(/\r\n?/g, '\n').split('\n'), out = '', i = 0, para = [], paraLine = 0, m;
    function flush() { if (para.length) { out += '<p data-line="' + paraLine + '">' + inline(para.join(' ')) + '</p>'; para = []; } }
    while (i < lines.length) {
      var ln = lines[i];
      if (/^```/.test(ln)) {
        flush(); var start = i, code = []; i++;
        while (i < lines.length && !/^```/.test(lines[i])) code.push(lines[i++]);
        out += '<pre data-line="' + start + '"><code>' + esc(code.join('\n')) + '</code></pre>'; i++; continue;
      }
      if ((m = ln.match(/^(#{1,4})\s+(.*)$/))) { flush(); out += '<h' + m[1].length + ' data-line="' + i + '">' + inline(m[2]) + '</h' + m[1].length + '>'; i++; continue; }
      if (/^\s{0,3}([-*_])(\s*\1){2,}\s*$/.test(ln)) { flush(); out += '<hr data-line="' + i + '">'; i++; continue; }
      if (ln.indexOf('|') >= 0 && i + 1 < lines.length && /^\s*\|?\s*:?-{3,}:?\s*(\|\s*:?-{3,}:?\s*)*\|?\s*$/.test(lines[i + 1]) && lines[i + 1].indexOf('-') >= 0) {
        flush(); var tl = i, head = splitRow(ln); i += 2;
        out += '<table data-line="' + tl + '"><thead><tr>' + head.map(function (c) { return '<th>' + inline(c) + '</th>'; }).join('') + '</tr></thead><tbody>';
        while (i < lines.length && lines[i].indexOf('|') >= 0 && lines[i].trim()) {
          out += '<tr data-line="' + i + '">' + splitRow(lines[i]).map(function (c) { return '<td>' + inline(c) + '</td>'; }).join('') + '</tr>'; i++;
        }
        out += '</tbody></table>'; continue;
      }
      if (/^\s*[-*]\s+/.test(ln)) {
        flush(); out += '<ul>';
        while (i < lines.length && /^\s*[-*]\s+/.test(lines[i])) { out += '<li data-line="' + i + '">' + inline(lines[i].replace(/^\s*[-*]\s+/, '')) + '</li>'; i++; }
        out += '</ul>'; continue;
      }
      if (/^\s*\d+\.\s+/.test(ln)) {
        flush(); out += '<ol>';
        while (i < lines.length && /^\s*\d+\.\s+/.test(lines[i])) { out += '<li data-line="' + i + '">' + inline(lines[i].replace(/^\s*\d+\.\s+/, '')) + '</li>'; i++; }
        out += '</ol>'; continue;
      }
      if (/^>\s?/.test(ln)) {
        flush(); var ql = i, q = [];
        while (i < lines.length && /^>\s?/.test(lines[i])) q.push(lines[i++].replace(/^>\s?/, ''));
        out += '<blockquote data-line="' + ql + '">' + inline(q.join(' ')) + '</blockquote>'; continue;
      }
      if (!ln.trim()) { flush(); i++; continue; }
      if (!para.length) paraLine = i;
      para.push(ln); i++;
    }
    flush();
    return out;
  }

  /* ====================== 사진: 줄이기 + 메타데이터 제거 ====================== */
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

  /* ====================== 화면 만들기 ====================== */
  var key = null;          // 메모리에만 보관
  var editing = null;      // { path, sha, extra } — 기존 글을 고치는 중이면
  var tags = [];
  var slugTouched = false;
  var snapshot = '';
  var selValue = '';       // 글 선택 칸의 현재 값(취소 시 되돌리기용)
  var lastTyped = 0;
  var previewTimer = null, draftTimer = null, draftAt = '';

  /* --- 로그인 --- */
  var keyIn = el('input', { type: 'password', autocomplete: 'off', placeholder: '글쓴이 키 (ADMIN_KEY)', 'aria-label': '글쓴이 키' });
  var connectBtn = el('button', { type: 'button', text: '연결' });
  var loginMsg = el('p', { class: 'w-msg', role: 'status' });
  var rememberIn = el('input', { type: 'checkbox', id: 'w-remember' });
  rememberIn.checked = LS.get('remember') !== '0';
  var rememberRow = el('label', { class: 'w-check', for: 'w-remember' }, [rememberIn, document.createTextNode(' 이 기기에서 키 기억하기 (60일)')]);
  var login = el('div', { class: 'w-login' }, [
    el('p', { class: 'w-hint', text: '글쓴이 키를 입력하면 글을 쓰고 고칠 수 있습니다.' }),
    el('div', { class: 'w-row' }, [keyIn, connectBtn]), rememberRow,
    el('p', { class: 'w-hint', text: '내 개인 기기에서만 켜세요. 공용 컴퓨터에서는 끄거나, 사용 후 [연결 끊기]를 누르면 저장된 키가 지워집니다.' }),
    loginMsg
  ]);

  /* --- 상단 바 --- */
  var postSel = el('select', { 'aria-label': '글 선택' });
  var newBtn = el('button', { type: 'button', class: 'w-ghost', text: '새 글' });
  var outBtn = el('button', { type: 'button', class: 'w-ghost', text: '연결 끊기' });
  var statusEl = el('span', { class: 'w-status', role: 'status' });
  var publishBtn = el('button', { type: 'button', class: 'w-primary', text: '발행', title: '발행 (Ctrl/⌘ + Enter)' });
  var top = el('div', { class: 'w-top' }, [postSel, newBtn, outBtn, el('span', { class: 'w-spacer' }), statusEl, publishBtn]);
  var noticeEl = el('div', { class: 'w-notice', hidden: 'hidden', role: 'status' });

  /* --- 제목·메타 --- */
  var titleIn = el('input', { type: 'text', class: 'w-title', maxlength: '120', placeholder: '제목을 입력하세요', 'aria-label': '제목' });
  var dateIn = el('input', { type: 'date' });
  var slugIn = el('input', { type: 'text', maxlength: '80', placeholder: '영문-소문자-숫자', autocapitalize: 'off', spellcheck: 'false' });
  var slugHint = el('span', { class: 'w-hint w-slughint' });
  var tagInput = el('input', { type: 'text', class: 'w-taginput', placeholder: '태그 입력 후 Enter', 'aria-label': '태그 추가' });
  var tagsBox = el('div', { class: 'w-tags' }, [tagInput]);
  var summaryIn = el('textarea', { rows: '2', maxlength: '300', placeholder: '이 글의 결론을 한두 문장으로 (검색·AI 요약에 쓰입니다)', 'aria-label': '요약' });
  var sumCount = el('span', { class: 'w-count' });

  var meta = el('div', { class: 'w-meta' }, [
    field('날짜', dateIn),
    field('주소', slugIn, slugHint),
    el('div', { class: 'w-field w-tagfield' }, [el('span', { class: 'w-label', text: '태그' }), tagsBox])
  ]);
  var summaryBox = el('div', { class: 'w-field' }, [
    el('span', { class: 'w-label' }, [document.createTextNode('요약 '), sumCount]), summaryIn
  ]);

  /* --- 도구 모음 --- */
  var bodyIn = el('textarea', { class: 'w-body', placeholder: '여기에 마크다운으로 쓰세요. 사진은 끌어놓거나 붙여넣을 수 있습니다.', spellcheck: 'false', 'aria-label': '본문' });
  var fileIn = el('input', { type: 'file', accept: 'image/*', multiple: 'multiple', class: 'w-file', hidden: 'hidden' });
  var toolbar = el('div', { class: 'w-toolbar', role: 'toolbar', 'aria-label': '서식' });
  var TOOLS = [
    ['B', '굵게 (Ctrl/⌘+B)', function () { wrap('**', '**', '굵은 글씨'); }, 'b'],
    ['I', '기울임 (Ctrl/⌘+I)', function () { wrap('*', '*', '기울임'); }, 'i'],
    ['H2', '큰 소제목', function () { heading(2); }],
    ['H3', '작은 소제목', function () { heading(3); }],
    ['• 목록', '글머리 기호 목록', function () { listLines('- '); }],
    ['1. 목록', '번호 목록', function () { listLines('1. '); }],
    ['❝ 인용', '인용', function () { listLines('> '); }],
    ['{ }', '코드', function () { codeMark(); }],
    ['링크', '링크 (Ctrl/⌘+K)', function () { linkMark(); }, 'k'],
    ['사진', '사진 넣기 (끌어놓기·붙여넣기도 가능)', function () { fileIn.click(); }]
  ];
  var shortcuts = {};
  TOOLS.forEach(function (t) {
    var b = el('button', { type: 'button', class: 'w-tool', text: t[0], title: t[1], 'aria-label': t[1] });
    b.addEventListener('mousedown', function (e) { e.preventDefault(); });   // 본문 선택이 풀리지 않게
    b.addEventListener('click', t[2]);
    if (t[3]) shortcuts[t[3]] = t[2];
    toolbar.appendChild(b);
  });
  var tabWrite = el('button', { type: 'button', class: 'w-tab is-on', text: '쓰기' });
  var tabPrev = el('button', { type: 'button', class: 'w-tab', text: '미리보기' });
  var tabs = el('div', { class: 'w-tabs' }, [tabWrite, tabPrev]);

  /* --- 본문 | 미리보기 --- */
  var dropHint = el('div', { class: 'w-drop', text: '여기에 사진을 놓으세요', 'aria-hidden': 'true' });
  var editPane = el('div', { class: 'w-pane w-editpane' }, [bodyIn, dropHint]);
  var preview = el('article', { class: 'w-preview post', 'aria-label': '미리보기' });
  var prevPane = el('div', { class: 'w-pane w-prevpane' }, [preview]);
  var panes = el('div', { class: 'w-panes' }, [editPane, prevPane]);

  /* --- 하단: 점검 칩, 글자 수 --- */
  var checksEl = el('div', { class: 'w-checks' });
  var statsEl = el('span', { class: 'w-stats' });
  var bottom = el('div', { class: 'w-bottom' }, [checksEl, statsEl]);
  var toastEl = el('div', { class: 'w-toast', role: 'status', 'aria-live': 'polite' });

  var app = el('div', { class: 'w-app', hidden: 'hidden', 'data-view': 'write' }, [
    top, noticeEl, titleIn, meta, summaryBox, tabs, toolbar, panes, bottom, fileIn
  ]);
  root.appendChild(login);
  root.appendChild(app);
  root.appendChild(toastEl);

  /* ====================== 알림 ====================== */
  var toastTimer = null;
  function toast(msg, kind) {
    toastEl.textContent = msg;
    toastEl.className = 'w-toast is-on' + (kind ? ' is-' + kind : '');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { toastEl.className = 'w-toast'; }, 3200);
  }
  function notice(nodes, kind) {
    noticeEl.textContent = '';
    noticeEl.className = 'w-notice' + (kind ? ' is-' + kind : '');
    (Array.isArray(nodes) ? nodes : [document.createTextNode(String(nodes))]).forEach(function (n) { noticeEl.appendChild(n); });
    var x = el('button', { type: 'button', class: 'w-x', text: '×', 'aria-label': '닫기' });
    x.addEventListener('click', function () { noticeEl.hidden = true; });
    noticeEl.appendChild(x);
    noticeEl.hidden = false;
  }

  /* ====================== 상태 ====================== */
  function readFields() {
    return {
      title: titleIn.value.trim(),
      date: dateIn.value,
      slug: slugIn.value.trim(),
      tags: tags.slice(),
      summary: summaryIn.value.trim().replace(/\s*\n\s*/g, ' '),
      body: bodyIn.value,
      extra: editing ? editing.extra : []
    };
  }
  function snap() {
    var f = readFields();
    return JSON.stringify([f.title, f.date, f.slug, f.tags, f.summary, f.body]);
  }
  function isDirty() { return snap() !== snapshot; }
  function markClean() { snapshot = snap(); updateStatus(); }

  function currentPath() {
    if (editing) return editing.path;
    return '_posts/' + dateIn.value + '-' + slugIn.value.trim() + '.md';
  }
  function postUrl(path) {
    var m = path.match(/^_posts\/(\d{4})-(\d{2})-\d{2}-(.+)\.md$/);
    return m ? BASE + '/blog/' + m[1] + '/' + m[2] + '/' + m[3] + '/' : BASE + '/blog/';
  }
  function updateStatus() {
    var dirty = isDirty();
    var txt;
    if (editing) txt = dirty ? '● 저장 안 된 변경' : '✓ 저장됨';
    else txt = draftAt ? '초안 자동 저장 ' + draftAt : (dirty ? '● 작성 중' : '새 글');
    statusEl.textContent = txt;
    statusEl.className = 'w-status' + (dirty && editing ? ' is-dirty' : '');
    publishBtn.textContent = editing ? '수정 저장' : '발행';
    publishBtn.title = (editing ? '수정 저장' : '발행') + ' (Ctrl/⌘ + Enter)';
  }
  function setMode() {
    var isEdit = !!editing;
    slugIn.disabled = isEdit; dateIn.disabled = isEdit;
    updateStatus();
  }

  /* ====================== 태그 칩 ====================== */
  function renderTags() {
    [].slice.call(tagsBox.querySelectorAll('.w-tag')).forEach(function (n) { n.remove(); });
    tags.forEach(function (t, i) {
      var x = el('button', { type: 'button', class: 'w-tagx', 'aria-label': t + ' 태그 삭제', text: '×' });
      x.addEventListener('click', function () { tags.splice(i, 1); renderTags(); changed(); tagInput.focus(); });
      tagsBox.insertBefore(el('span', { class: 'w-tag' }, [document.createTextNode(t), x]), tagInput);
    });
  }
  function addTag(raw) {       // 쉼표·줄바꿈으로 나눠 여러 개를 한꺼번에 넣을 수 있다
    var added = false, full = false;
    String(raw).split(/[,\n]/).forEach(function (part) {
      var t = part.trim().replace(/^#/, '').slice(0, 30);
      if (!t || tags.indexOf(t) >= 0) return;
      if (tags.length >= 10) { full = true; return; }
      tags.push(t); added = true;
    });
    if (added) { renderTags(); changed(); }
    if (full) toast('태그는 10개까지 넣을 수 있습니다.');
    return true;
  }
  function splitTagInput() {   // 휴대폰 키보드·한글 입력기는 쉼표 키 이벤트가 없을 수 있어 입력된 글자로 판단한다
    if (!/[,\n]/.test(tagInput.value)) return;
    var parts = tagInput.value.split(/[,\n]/), rest = parts.pop();
    addTag(parts.join(','));
    tagInput.value = rest;
  }
  tagInput.addEventListener('input', function (e) { if (!e.isComposing) splitTagInput(); });
  tagInput.addEventListener('compositionend', splitTagInput);
  function setTags(arr) { tags = (arr || []).slice(); renderTags(); }
  tagInput.addEventListener('keydown', function (e) {
    if (e.isComposing || e.keyCode === 229) return;
    if (e.key === 'Enter' || e.key === ',') { e.preventDefault(); if (addTag(tagInput.value)) tagInput.value = ''; }
    else if (e.key === 'Backspace' && !tagInput.value && tags.length) { tags.pop(); renderTags(); changed(); }
  });
  tagInput.addEventListener('blur', function () { if (addTag(tagInput.value)) tagInput.value = ''; });
  tagsBox.addEventListener('click', function (e) { if (e.target === tagsBox) tagInput.focus(); });

  /* ====================== 본문 편집 도구 ====================== */
  function fire() { bodyIn.dispatchEvent(new Event('input', { bubbles: true })); }
  function replaceRange(s, e, text, selS, selE) {
    bodyIn.focus();
    bodyIn.setSelectionRange(s, e);
    var done = false;
    try { done = document.execCommand('insertText', false, text); } catch (x) { done = false; }   // 실행 취소(Ctrl+Z)가 되도록
    if (!done) { bodyIn.setRangeText(text, s, e, 'end'); fire(); }
    bodyIn.setSelectionRange(selS, selE);
  }
  function wrap(pre, post, ph) {
    var s = bodyIn.selectionStart, e = bodyIn.selectionEnd, v = bodyIn.value, chosen = v.slice(s, e);
    if (chosen && v.slice(s - pre.length, s) === pre && v.slice(e, e + post.length) === post) {
      replaceRange(s - pre.length, e + post.length, chosen, s - pre.length, s - pre.length + chosen.length);
      return;
    }
    var inner = chosen || ph;
    replaceRange(s, e, pre + inner + post, s + pre.length, s + pre.length + inner.length);
  }
  function lineEdit(fn) {
    var v = bodyIn.value, s = bodyIn.selectionStart, e = bodyIn.selectionEnd;
    var ls = v.lastIndexOf('\n', s - 1) + 1, le = v.indexOf('\n', e);
    if (le < 0) le = v.length;
    var res = fn(v.slice(ls, le).split('\n')).join('\n');
    replaceRange(ls, le, res, ls, ls + res.length);
  }
  function heading(n) {
    var p = new Array(n + 1).join('#') + ' ';
    lineEdit(function (ls) {
      var all = ls.every(function (l) { return l.indexOf(p) === 0; });
      return ls.map(function (l) { var b = l.replace(/^#{1,6}\s+/, ''); return all ? b : p + b; });
    });
  }
  function listLines(p) {
    var ordered = p === '1. ';
    lineEdit(function (ls) {
      var re = ordered ? /^\d+\.\s+/ : (p === '> ' ? /^>\s?/ : /^[-*]\s+/);
      var all = ls.every(function (l) { return !l.trim() || re.test(l); });
      var n = 0;
      return ls.map(function (l) {
        if (!l.trim()) return l;
        var b = l.replace(/^(\d+\.\s+|[-*]\s+|>\s?)/, '');
        n++;
        return all ? b : (ordered ? n + '. ' : p) + b;
      });
    });
  }
  function codeMark() {
    var s = bodyIn.selectionStart, e = bodyIn.selectionEnd, chosen = bodyIn.value.slice(s, e);
    if (chosen.indexOf('\n') >= 0) replaceRange(s, e, '```\n' + chosen + '\n```', s + 4, s + 4 + chosen.length);
    else wrap('`', '`', '코드');
  }
  function linkMark() {
    var s = bodyIn.selectionStart, e = bodyIn.selectionEnd, chosen = bodyIn.value.slice(s, e);
    if (chosen) {
      replaceRange(s, e, '[' + chosen + '](https://)', s + chosen.length + 3, s + chosen.length + 11);
    } else {
      replaceRange(s, e, '[링크 텍스트](https://)', s + 1, s + 1 + '링크 텍스트'.length);
    }
  }
  // Enter 로 목록·인용 이어 쓰기 (빈 항목에서 Enter 하면 목록 종료)
  function continueList(e) {
    var v = bodyIn.value, s = bodyIn.selectionStart;
    if (s !== bodyIn.selectionEnd) return false;
    var ls = v.lastIndexOf('\n', s - 1) + 1, le = v.indexOf('\n', s); if (le < 0) le = v.length;
    var line = v.slice(ls, le), m = line.match(/^(\s*)([-*]|\d+\.|>)\s(.*)$/);
    if (!m || s < ls + m[1].length + m[2].length + 1) return false;
    e.preventDefault();
    if (!m[3].trim()) { replaceRange(ls, le, '', ls, ls); return true; }
    var marker = /^\d+\.$/.test(m[2]) ? (parseInt(m[2], 10) + 1) + '.' : m[2];
    var ins = '\n' + m[1] + marker + ' ';
    replaceRange(s, s, ins, s + ins.length, s + ins.length);
    return true;
  }

  bodyIn.addEventListener('keydown', function (e) {
    lastTyped = Date.now();
    if (e.isComposing || e.keyCode === 229) return;           // 한글 조합 중에는 건드리지 않는다
    var mod = e.metaKey || e.ctrlKey;
    if (mod && e.key === 'Enter') { e.preventDefault(); publish(); return; }
    if (mod && !e.shiftKey && !e.altKey && shortcuts[e.key.toLowerCase()]) { e.preventDefault(); shortcuts[e.key.toLowerCase()](); return; }
    if (e.key === 'Enter' && !mod && !e.shiftKey && !e.altKey) continueList(e);
  });

  /* ====================== 사진 올리기 ====================== */
  function insertAtCaret(text) {
    var s = bodyIn.selectionStart == null ? bodyIn.value.length : bodyIn.selectionStart;
    var e = bodyIn.selectionEnd == null ? s : bodyIn.selectionEnd;
    var lead = s > 0 && bodyIn.value.charAt(s - 1) !== '\n' ? '\n\n' : (s > 0 && bodyIn.value.slice(s - 2, s) !== '\n\n' ? '\n' : '');
    var ins = lead + text + '\n\n';
    replaceRange(s, e, ins, s + ins.length, s + ins.length);
  }
  function replaceInBody(from, to, selectAlt) {
    var v = bodyIn.value, idx = v.indexOf(from);
    if (idx < 0) return;
    replaceRange(idx, idx + from.length, to, idx + to.length, idx + to.length);
    if (selectAlt) { bodyIn.focus(); bodyIn.setSelectionRange(idx + 2, idx + 2); }   // 대괄호 안에서 바로 설명을 쓸 수 있게
  }
  function uploadOne(file) {
    var id = 'up-' + (++uploadSeq) + '-' + randId();
    var placeholder = '![사진 올리는 중](#' + id + ')';
    insertAtCaret(placeholder);
    toast('사진을 줄이는 중…');
    return processImage(file).then(function (r) {
      if (!r.blob) throw new Error('bad image');
      var path = 'blog/assets/img/' + kstDate().slice(0, 7) + '/img-' + randId() + '.' + r.ext;   // 원본 파일명은 쓰지 않는다
      return blobToB64(r.blob).then(function (b64) {
        if (b64.length > 3400000) throw new Error('bad image');
        return api({ action: 'image', key: key, path: path, b64: b64 });
      }).then(function () {
        try { localImgs['/' + path] = URL.createObjectURL(r.blob); } catch (e) { /* 미리보기만 못 볼 뿐 */ }
        replaceInBody(placeholder, "![]({{ '/" + path + "' | relative_url }})", true);
        toast('사진을 넣었습니다. [ ] 안에 사진 설명을 입력하세요.', 'ok');
      });
    }).catch(function (err) {
      replaceInBody(placeholder, '', false);
      toast(err && err.message === 'bad image' ? '이 사진은 올릴 수 없습니다. (형식·용량)' : errText(err), 'err');
    });
  }
  var uploadSeq = 0;
  function uploadImages(files) {
    var list = [].slice.call(files || []).filter(function (f) { return /^image\//.test(f.type) || /\.(jpe?g|png|webp|gif|heic)$/i.test(f.name); });
    if (!list.length) return;
    list.reduce(function (p, f) { return p.then(function () { return uploadOne(f); }); }, Promise.resolve());
  }
  fileIn.addEventListener('change', function () { uploadImages(fileIn.files); fileIn.value = ''; });
  bodyIn.addEventListener('paste', function (e) {
    var items = (e.clipboardData && e.clipboardData.files) || [];
    if (items.length && [].some.call(items, function (f) { return /^image\//.test(f.type); })) { e.preventDefault(); uploadImages(items); }
  });
  ['dragenter', 'dragover'].forEach(function (ev) {
    editPane.addEventListener(ev, function (e) {
      if (e.dataTransfer && [].indexOf.call(e.dataTransfer.types || [], 'Files') >= 0) { e.preventDefault(); editPane.classList.add('is-drop'); }
    });
  });
  ['dragleave', 'drop'].forEach(function (ev) {
    editPane.addEventListener(ev, function (e) { if (ev === 'drop' || e.target === editPane || e.target === dropHint) editPane.classList.remove('is-drop'); });
  });
  editPane.addEventListener('drop', function (e) {
    if (e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files.length) { e.preventDefault(); uploadImages(e.dataTransfer.files); }
  });

  /* ====================== 실시간 미리보기 · 점검 ====================== */
  function renderPreview() {
    var f = readFields();
    var head = '<h1>' + (f.title ? esc(f.title) : '<span class="w-ph">제목을 입력하세요</span>') + '</h1>' +
      '<p class="meta"><time>' + esc(f.date || '') + '</time>' + (f.tags.length ? ' · ' + esc(f.tags.join(', ')) : '') + '</p>' +
      (f.summary ? '<p class="summary">' + esc(f.summary) + '</p>' : '');
    var body = f.body.trim() ? renderMd(f.body) : '<p class="w-ph">본문이 여기에 실시간으로 보입니다.</p>';
    var keepTop = prevPane.scrollTop;
    preview.innerHTML = head + '<div class="content">' + body + '</div>';
    prevPane.scrollTop = keepTop;
    followCaret();
  }
  function caretLine() { return bodyIn.value.slice(0, bodyIn.selectionStart).split('\n').length - 1; }
  function followCaret() {
    var L = caretLine(), best = null;
    [].forEach.call(preview.querySelectorAll('[data-line]'), function (b) {
      b.classList.remove('is-active');
      if (+b.getAttribute('data-line') <= L) best = b;
    });
    if (!best || document.activeElement !== bodyIn) return;
    best.classList.add('is-active');
    var t = best.offsetTop, h = best.offsetHeight, v = prevPane.scrollTop, ch = prevPane.clientHeight;
    if (t < v + 8) prevPane.scrollTop = Math.max(0, t - 24);
    else if (t + h > v + ch - 8) prevPane.scrollTop = t + h - ch + 24;
  }
  function goToLine(n) {
    var lines = bodyIn.value.split('\n'), off = 0;
    for (var k = 0; k < n && k < lines.length; k++) off += lines[k].length + 1;
    setView('write');
    bodyIn.focus();
    bodyIn.setSelectionRange(off, off + (lines[n] || '').length);
    var lh = parseFloat(getComputedStyle(bodyIn).lineHeight) || 24;
    bodyIn.scrollTop = Math.max(0, n * lh - bodyIn.clientHeight / 3);
  }
  preview.addEventListener('click', function (e) {
    var a = e.target.closest && e.target.closest('a'); if (a) e.preventDefault();
    var b = e.target.closest && e.target.closest('[data-line]');
    if (b) goToLine(+b.getAttribute('data-line'));
  });
  preview.addEventListener('error', function (e) {      // 아직 배포 전이거나 경로가 잘못된 사진
    if (e.target && e.target.tagName === 'IMG') { e.target.classList.add('is-broken'); e.target.title = '사진을 불러오지 못했습니다 (배포 전이면 1~2분 뒤 보입니다)'; }
  }, true);
  ['keyup', 'click', 'focus'].forEach(function (ev) { bodyIn.addEventListener(ev, followCaret); });
  bodyIn.addEventListener('scroll', function () {       // 직접 스크롤할 때 미리보기도 비율로 따라가기
    if (Date.now() - lastTyped < 400 || document.activeElement !== bodyIn && false) return;
    var r = bodyIn.scrollTop / Math.max(1, bodyIn.scrollHeight - bodyIn.clientHeight);
    prevPane.scrollTop = r * Math.max(0, prevPane.scrollHeight - prevPane.clientHeight);
  });

  function checks(f) {
    var out = [], len = f.body.replace(/\s/g, '').length;
    out.push([f.title.length >= 8 && f.title.length <= 60, f.title ? '제목 ' + f.title.length + '자' + (f.title.length >= 8 && f.title.length <= 60 ? '' : ' (권장 8~60)') : '제목 없음']);
    out.push([f.summary.length >= 40 && f.summary.length <= 160, f.summary ? '요약 ' + f.summary.length + '자' + (f.summary.length >= 40 && f.summary.length <= 160 ? '' : ' (권장 40~160)') : '요약 없음']);
    var needHead = len > 600 && !/^#{2,3}\s/m.test(f.body);
    out.push([!needHead, needHead ? '소제목(##) 없음' : '구조 OK']);
    var noAlt = (f.body.match(/!\[\s*\]\(/g) || []).length;
    out.push([noAlt === 0, noAlt ? '사진 설명 ' + noAlt + '개 비어 있음' : '사진 설명 OK', noAlt ? 'alt' : null]);
    out.push([len >= 300, len >= 300 ? '본문 ' + len + '자' : '본문이 짧습니다 (' + len + '자)']);
    return out;
  }
  function renderChecks() {
    var f = readFields();
    checksEl.textContent = '';
    checks(f).forEach(function (c) {
      var chip = el(c[2] ? 'button' : 'span', { class: 'w-chip ' + (c[0] ? 'is-ok' : 'is-warn'), text: (c[0] ? '✓ ' : '! ') + c[1] });
      if (c[2]) { chip.setAttribute('type', 'button'); chip.title = '눌러서 해당 사진으로 이동'; chip.addEventListener('click', jumpToMissingAlt); }
      checksEl.appendChild(chip);
    });
    sumCount.textContent = f.summary.length + '/160';
    var chars = f.body.replace(/\s/g, '').length;
    statsEl.textContent = chars.toLocaleString('ko-KR') + '자 · 약 ' + Math.max(1, Math.ceil(chars / 500)) + '분';
  }
  function jumpToMissingAlt() {
    var m = /!\[\s*\]\(/.exec(bodyIn.value);
    if (!m) return;
    setView('write'); bodyIn.focus();
    bodyIn.setSelectionRange(m.index + 2, m.index + 2);
    var n = bodyIn.value.slice(0, m.index).split('\n').length - 1;
    var lh = parseFloat(getComputedStyle(bodyIn).lineHeight) || 24;
    bodyIn.scrollTop = Math.max(0, n * lh - bodyIn.clientHeight / 3);
    toast('[ ] 안에 사진 설명을 입력하세요.');
  }
  function updateSlugHint() {
    var s = slugIn.value.trim(), d = dateIn.value || kstDate();
    if (editing) { slugHint.textContent = postUrl(editing.path); return; }
    slugHint.textContent = s ? BASE + '/blog/' + d.slice(0, 4) + '/' + d.slice(5, 7) + '/' + s + '/' : '영문 주소를 입력하세요 (비우면 자동 생성)';
    slugHint.className = 'w-hint w-slughint' + (s && !SLUG_RE.test(s) ? ' is-bad' : '');
  }

  function changed() {
    lastTyped = Date.now();
    clearTimeout(previewTimer);
    previewTimer = setTimeout(renderPreview, 80);
    renderChecks(); updateSlugHint(); updateStatus();
    saveDraft();
  }
  [titleIn, summaryIn, bodyIn, dateIn].forEach(function (n) { n.addEventListener('input', changed); });
  titleIn.addEventListener('input', function () {
    if (!editing && !slugTouched) { slugIn.value = slugify(titleIn.value); updateSlugHint(); }
  });
  slugIn.addEventListener('input', function () { slugTouched = !!slugIn.value; changed(); });
  titleIn.addEventListener('keydown', function (e) { if (e.key === 'Enter' && !e.isComposing) { e.preventDefault(); summaryIn.focus(); } });

  /* ====================== 초안 자동 저장 (새 글만) ====================== */
  function saveDraft() {
    if (editing) return;
    clearTimeout(draftTimer);
    draftTimer = setTimeout(function () {
      var f = readFields();
      if (!f.title && !f.body && !f.summary && !f.tags.length) { LS.del('draft'); draftAt = ''; updateStatus(); return; }
      LS.set('draft', JSON.stringify({ title: f.title, tags: f.tags, summary: f.summary, body: f.body, slug: f.slug, touched: slugTouched }));
      draftAt = kstTime(); updateStatus();
    }, 500);
  }
  function restoreDraft() {
    var raw = LS.get('draft');
    if (!raw) return false;
    try {
      var d = JSON.parse(raw);
      titleIn.value = d.title || ''; summaryIn.value = d.summary || ''; bodyIn.value = d.body || '';
      slugIn.value = d.slug || ''; slugTouched = !!d.touched; setTags(Array.isArray(d.tags) ? d.tags : []);
      return !!(d.title || d.body || d.summary);
    } catch (e) { return false; }
  }

  /* ====================== 새 글 · 불러오기 ====================== */
  function blank() {
    editing = null; slugTouched = false; draftAt = '';
    titleIn.value = ''; summaryIn.value = ''; bodyIn.value = ''; slugIn.value = '';
    setTags([]); dateIn.value = kstDate();
    postSel.value = ''; selValue = '';
    noticeEl.hidden = true;
    LS.del('draft');
    setMode(); changed(); markClean();
  }
  function confirmLeave() {
    if (!isDirty()) return true;
    if (!editing && !snap().replace(/[\[\]",]/g, '').replace(kstDate(), '').trim()) return true;
    return window.confirm('저장하지 않은 내용이 있습니다. 계속할까요?');
  }
  function loadList(selectPath) {
    return api({ action: 'list', key: key }).then(function (j) {
      postSel.textContent = '';
      postSel.appendChild(el('option', { value: '', text: '— 기존 글 불러오기 (' + j.posts.length + ') —' }));
      j.posts.forEach(function (p) { postSel.appendChild(el('option', { value: p.path, text: p.name.replace(/\.md$/, '') })); });
      if (selectPath) postSel.value = selectPath;
      selValue = postSel.value;
    });
  }

  /* ====================== 이벤트 ====================== */
  var KEY_TTL = 60 * 24 * 3600e3;   // 저장한 키는 60일 뒤 만료
  function savedKey() {
    try {
      var o = JSON.parse(LS.get('key') || 'null');
      if (o && o.k && Date.now() - o.t < KEY_TTL) return o.k;
    } catch (e) { /* 아래에서 지움 */ }
    LS.del('key');
    return null;
  }
  connectBtn.addEventListener('click', connect);
  keyIn.addEventListener('keydown', function (e) { if (e.key === 'Enter') { e.preventDefault(); connect(); } });
  function connect() {
    var k = keyIn.value.trim() || savedKey() || '';
    if (!k) { loginMsg.textContent = '키를 입력하세요.'; return; }
    connectWith(k, false);
  }
  function connectWith(k, auto) {
    connectBtn.disabled = true; loginMsg.textContent = auto ? '저장된 키로 연결 중…' : '확인 중…';
    key = k;
    loadList().then(function () {
      if (auto || rememberIn.checked) LS.set('key', JSON.stringify({ k: k, t: Date.now() })); else LS.del('key');
      if (!auto) LS.set('remember', rememberIn.checked ? '1' : '0');
      keyIn.value = '';
      login.hidden = true; app.hidden = false;
      editing = null; slugTouched = false; dateIn.value = kstDate();
      var had = restoreDraft();
      setMode(); changed(); markClean();
      if (had) notice('이전에 쓰던 초안을 불러왔습니다.');
      titleIn.focus();
    }).catch(function (err) {
      key = null;
      var bad = err && err.message === 'unauthorized';
      if (bad) LS.del('key');   // 저장된 키가 더는 맞지 않으면 지운다
      loginMsg.textContent = (auto && bad ? '저장된 키가 더 이상 유효하지 않습니다. 새 키를 입력하세요. ' : '') + errText(err);
    }).then(function () { connectBtn.disabled = false; });
  }

  outBtn.addEventListener('click', function () {
    if (!confirmLeave()) return;
    key = null; editing = null;
    LS.del('key');                // 연결을 끊으면 저장된 키도 지운다
    app.hidden = true; login.hidden = false; loginMsg.textContent = '저장된 키를 지웠습니다.';
  });

  newBtn.addEventListener('click', function () {
    if (!confirmLeave()) return;
    blank(); titleIn.focus();
  });

  postSel.addEventListener('change', function () {
    var path = postSel.value;
    if (!confirmLeave()) { postSel.value = selValue; return; }
    if (!path) { blank(); return; }
    toast('불러오는 중…');
    api({ action: 'get', key: key, path: path }).then(function (j) {
      var p = parsePost(j.content);
      editing = { path: j.path, sha: j.sha, extra: p.extra };
      var m = path.match(/^_posts\/(\d{4}-\d{2}-\d{2})-(.+)\.md$/);
      dateIn.value = m[1]; slugIn.value = m[2]; slugTouched = true;
      titleIn.value = p.title; summaryIn.value = p.summary; bodyIn.value = p.body; setTags(p.tags);
      selValue = path; noticeEl.hidden = true;
      setMode(); changed(); markClean();
      toast('글을 불러왔습니다.', 'ok');
    }).catch(function (err) { postSel.value = selValue; toast(errText(err), 'err'); });
  });

  /* --- 모바일 탭 --- */
  function setView(v) {
    app.setAttribute('data-view', v);
    tabWrite.className = 'w-tab' + (v === 'write' ? ' is-on' : '');
    tabPrev.className = 'w-tab' + (v === 'preview' ? ' is-on' : '');
    if (v === 'preview') renderPreview();
  }
  tabWrite.addEventListener('click', function () { setView('write'); });
  tabPrev.addEventListener('click', function () { setView('preview'); });

  /* --- 발행 --- */
  function publish() {
    if (app.hidden || publishBtn.disabled) return;
    var f = readFields();
    if (!f.title) { toast('제목을 입력하세요.', 'err'); titleIn.focus(); return; }
    if (!f.body.trim()) { toast('본문을 입력하세요.', 'err'); bodyIn.focus(); return; }
    if (!f.summary) { toast('요약을 입력하세요. (검색·AI 노출에 중요합니다)', 'err'); summaryIn.focus(); return; }
    if (/\(#up-/.test(f.body)) { toast('사진을 올리는 중입니다. 잠시 뒤 다시 시도하세요.', 'err'); return; }
    if (editing && !isDirty()) { toast('변경된 내용이 없습니다.'); return; }
    if (!editing) {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(dateIn.value)) { toast('날짜를 확인하세요.', 'err'); return; }
      if (!slugIn.value.trim()) slugIn.value = slugify(f.title) || ('post-' + randId());
      slugIn.value = slugIn.value.trim().toLowerCase();
      if (!SLUG_RE.test(slugIn.value)) { toast('주소는 영문 소문자·숫자·하이픈만 쓸 수 있습니다.', 'err'); slugIn.focus(); return; }
    }
    var path = currentPath();
    f = readFields();
    publishBtn.disabled = true; publishBtn.textContent = '저장 중…';
    api({
      action: 'put', key: key, path: path, sha: editing ? editing.sha : undefined,
      content: buildPost(f, !!editing),
      message: (editing ? 'post(edit): ' : 'post: ') + f.title.slice(0, 60)
    }).then(function (j) {
      var wasNew = !editing;
      editing = { path: path, sha: j.sha, extra: f.extra };
      LS.del('draft'); draftAt = '';
      setMode(); markClean();
      var a = el('a', { href: postUrl(path), target: '_blank', rel: 'noopener', text: '글 보기' });
      notice([document.createTextNode((wasNew ? '발행했습니다. ' : '저장했습니다. ') + '사이트에는 1~2분 뒤 반영됩니다. '), a], 'ok');
      if (wasNew) loadList(path);
    }).catch(function (err) {
      notice(errText(err) + (err && err.detail ? ' · ' + err.detail : ''), 'err');
    }).then(function () { publishBtn.disabled = false; updateStatus(); });
  }
  publishBtn.addEventListener('click', publish);

  document.addEventListener('keydown', function (e) {
    if (app.hidden) return;
    var mod = e.metaKey || e.ctrlKey;
    if (mod && (e.key === 's' || e.key === 'S')) { e.preventDefault(); if (editing) publish(); else toast('새 글은 [발행] 버튼이나 Ctrl/⌘+Enter 로 발행합니다.'); }
    else if (mod && e.key === 'Enter') { e.preventDefault(); publish(); }
  });
  window.addEventListener('beforeunload', function (e) {
    if (!app.hidden && isDirty() && (editing || snap().length > 60)) { e.preventDefault(); e.returnValue = ''; }
  });

  dateIn.value = kstDate();
  setMode();
  var auto = savedKey();
  if (auto) connectWith(auto, true);   // 저장된 키가 있으면 바로 연결
})();
