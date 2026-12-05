/** @OnlyCurrentDoc */
/**
 * 블로그 API (blog-api): 댓글 + 글 발행을 한 웹 앱에서 처리한다.
 * 구글시트의 확장 프로그램 → Apps Script에 붙여 넣어 사용. (설정 방법은 blog/README.md 참고)
 *
 * [댓글] 시트 `comments` 탭에 한 줄씩 쌓는다. hidden 칸을 체크하면 화면에서 사라진다(삭제 아님).
 * [조회수] 시트 `views` 탭에 글별 조회수를 센다(로그인 없음, 중복·남용 제한). 글 목록의 조회수·댓글수·인기글이 이 값을 쓴다.
 * [발행] 글쓰기 페이지(/blog/write/)가 ADMIN_KEY와 함께 보내면, GitHub 저장소에 마크다운/이미지를 커밋한다.
 *        GitHub 토큰은 이 스크립트의 속성에만 있고 브라우저로 나가지 않는다.
 *
 * 스크립트 속성(프로젝트 설정 → 스크립트 속성)
 *   ADMIN_KEY     (필수) 글쓴이 키. 길고 임의의 문자열. 댓글의 "글쓴이" 표시와 글 발행 모두에 쓰인다.
 *   GITHUB_TOKEN  (발행용) 이 저장소 하나에만 Contents 읽기/쓰기를 준 fine-grained 토큰
 *   GITHUB_REPO   (선택) 기본 Commonerd/songyounghwa
 *   GITHUB_BRANCH (선택) 기본 master
 *   COMMIT_NAME, COMMIT_EMAIL (선택) 커밋 작성자. 기본은 noreply 주소
 */
const SHEET_NAME = 'comments';
const HEADERS = ['time', 'post', 'name', 'text', 'official', 'hidden'];
const MAX_NAME = 20;
const MAX_TEXT = 1000;
const MIN_TEXT = 2;
const MIN_FILL_MS = 3000;          // 폼이 열린 뒤 이보다 빨리 제출하면 봇으로 간주
const MAX_PER_POST_PER_MIN = 10;   // 글 하나당 분당 저장 횟수
const MAX_WRITES_PER_MIN = 120;    // 전체 분당 저장 횟수 (글별 제한과 별개의 안전장치)
const VIEWS_SHEET = 'views';
const POST_URL_RE = /^\/blog\/\d{4}\/\d{2}\/[a-z0-9][a-z0-9-]{0,80}\/$/;   // 글 주소(page.url) 형식만 받는다
const MAX_VIEWS_PER_POST_PER_MIN = 60;
const MAX_VIEWS_PER_MIN = 600;
const MAX_VIEW_ROWS = 1000;        // 조회수 행 수 상한(엉뚱한 주소로 시트가 부풀지 않게)
const STATS_CACHE_SEC = 60;        // 조회수·댓글수 응답 캐시(초)
const LIST_CACHE_SEC = 30;         // 목록 응답 캐시(초). 숨김 처리는 최대 이만큼 늦게 반영된다.

// ---- 발행(GitHub) ----
const GH_API = 'https://api.github.com';
const DEFAULT_REPO = 'Commonerd/songyounghwa';
const DEFAULT_BRANCH = 'master';
const DEFAULT_COMMIT_NAME = 'Commonerd';
const DEFAULT_COMMIT_EMAIL = '92278529+Commonerd@users.noreply.github.com';
const POST_PATH_RE = /^_posts\/\d{4}-\d{2}-\d{2}-[a-z0-9][a-z0-9-]{0,80}\.md$/;
const IMAGE_PATH_RE = /^blog\/assets\/img\/\d{4}-\d{2}\/[a-z0-9][a-z0-9._-]{0,80}\.(jpg|png|webp|gif)$/;
const MAX_POST_CHARS = 200000;
const MAX_IMAGE_B64 = 3500000;     // base64 문자 수 (원본 약 2.6MB)
const MAX_ADMIN_FAILS = 10;        // 10분당 키 오류 허용 횟수. 넘으면 잠시 잠근다.

/** 처음 한 번(그리고 코드를 바꿔 새 권한이 필요할 때마다) 편집기에서 실행: 시트 생성 + 권한 승인 */
function setup() {
  getSheet_();
}

function getSheet_() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  let sh = ss.getSheetByName(SHEET_NAME);
  if (!sh) sh = ss.insertSheet(SHEET_NAME);
  if (sh.getLastRow() === 0) {
    sh.appendRow(HEADERS);
    sh.setFrozenRows(1);
  }
  return sh;
}

function json_(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj))
    .setMimeType(ContentService.MimeType.JSON);
}

function clean_(v, max) {
  let s = String(v == null ? '' : v).replace(/\r\n?/g, '\n').trim().slice(0, max);
  if (/^[=+\-@]/.test(s)) s = "'" + s; // 시트에서 수식으로 실행되지 않게
  return s;
}

/** 읽기: ?post=글ID → 숨기지 않은 댓글 목록(오래된 순), ?stats=1 → 글별 조회수·댓글수 */
function doGet(e) {
  if (e && e.parameter && e.parameter.stats) return statsResponse_();
  const post = String((e && e.parameter && e.parameter.post) || '').slice(0, 200);
  if (!post) return json_({ ok: false, error: 'post required' });

  const cache = CacheService.getScriptCache();
  const cacheKey = 'list:' + post;
  const hit = cache.get(cacheKey);
  if (hit) return ContentService.createTextOutput(hit).setMimeType(ContentService.MimeType.JSON);

  const sh = getSheet_();
  const n = sh.getLastRow() - 1;
  let rows = [];
  if (n > 0) {
    rows = sh.getRange(2, 1, n, HEADERS.length).getValues()
      .filter(r => r[1] === post && r[5] !== true)
      .map(r => ({
        time: r[0] instanceof Date ? r[0].toISOString() : String(r[0]),
        name: String(r[2]),
        text: String(r[3]),
        official: r[4] === true,
      }));
  }
  const body = JSON.stringify({ ok: true, rows: rows });
  cache.put(cacheKey, body, LIST_CACHE_SEC);
  return ContentService.createTextOutput(body).setMimeType(ContentService.MimeType.JSON);
}

/**
 * 쓰기. 본문 JSON에 action이 있으면 글 발행(관리자 전용), 없으면 댓글.
 * 댓글: {post, name, text, website(허니팟), t(폼 열린 뒤 경과 ms), key?}
 * 발행: {action: list|get|put|image, key, ...}
 */
function doPost(e) {
  let d;
  try {
    d = JSON.parse(e.postData.contents);
  } catch (err) {
    return json_({ ok: false, error: 'bad json' });
  }
  if (d && d.action === 'view') return json_(handleView_(d));   // 누구나(키 없음)
  if (d && d.action) {
    try {
      return json_(handleAdmin_(d));
    } catch (err) {
      console.error(err);
      return json_({ ok: false, error: 'server error' });
    }
  }
  return handleComment_(d);
}

/* ======================== 댓글 ======================== */

function handleComment_(d) {
  // 허니팟: 사람 눈에 안 보이는 칸이 채워져 있으면 봇. 성공한 척 응답해 재시도를 막는다.
  if (d.website) return json_({ ok: true, official: false });

  const post = clean_(d.post, 200);
  const name = clean_(d.name, MAX_NAME);
  const text = clean_(d.text, MAX_TEXT);
  if (!post || !name || !text) return json_({ ok: false, error: 'missing field' });
  if (text.length < MIN_TEXT) return json_({ ok: false, error: 'too short' });
  if (Number(d.t) < MIN_FILL_MS) return json_({ ok: false, error: 'too fast' });
  if (/https?:\/\/|www\.|[a-z0-9-]+\.(com|net|org|io|kr|co|xyz|ru|cn|info|biz|top|site|online)\b/i.test(name + ' ' + text)) {
    return json_({ ok: false, error: 'links not allowed' });
  }

  // 같은 키로 쓴 댓글은 "글쓴이" 표시. 틀린 키는 실패 횟수로 세지 않고 일반 댓글로 처리한다.
  const adminKey = PropertiesService.getScriptProperties().getProperty('ADMIN_KEY');
  const official = !!adminKey && typeof d.key === 'string' && safeEqual_(d.key, adminKey);

  const lock = LockService.getScriptLock();
  lock.waitLock(10000);
  try {
    const cache = CacheService.getScriptCache();
    const minute = Math.floor(Date.now() / 60000);

    const postBucket = 'p' + minute + ':' + post;
    const postCount = Number(cache.get(postBucket) || 0);
    if (postCount >= MAX_PER_POST_PER_MIN) return json_({ ok: false, error: 'too many requests' });

    const allBucket = 'w' + minute;
    const allCount = Number(cache.get(allBucket) || 0);
    if (allCount >= MAX_WRITES_PER_MIN) return json_({ ok: false, error: 'too many requests' });

    // 같은 글에 같은 내용 반복 작성 차단 (10분)
    const dupKey = 'd:' + Utilities.base64Encode(
      Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, post + '|' + name + '|' + text));
    if (cache.get(dupKey)) return json_({ ok: false, error: 'duplicate' });

    cache.put(postBucket, String(postCount + 1), 120);
    cache.put(allBucket, String(allCount + 1), 120);
    cache.put(dupKey, '1', 600);

    const sh = getSheet_();
    sh.appendRow([new Date(), post, name, text, official, false]);
    sh.getRange(sh.getLastRow(), HEADERS.indexOf('hidden') + 1).insertCheckboxes();
    cache.remove('list:' + post);
  } finally {
    lock.releaseLock();
  }
  return json_({ ok: true, official: official });
}

/* ======================== 조회수 · 통계 ======================== */

function getViewsSheet_() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  let sh = ss.getSheetByName(VIEWS_SHEET);
  if (!sh) sh = ss.insertSheet(VIEWS_SHEET);
  if (sh.getLastRow() === 0) {
    sh.appendRow(['post', 'views']);
    sh.setFrozenRows(1);
  }
  return sh;
}

/** {action:'view', post:'/blog/2026/12/슬러그/'} → 그 글의 조회수 +1. 브라우저가 글당 24시간에 한 번만 보낸다. */
function handleView_(d) {
  const post = String(d.post || '');
  if (!POST_URL_RE.test(post)) return { ok: false, error: 'bad post' };
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(5000)) return { ok: false, error: 'busy' };
  try {
    const cache = CacheService.getScriptCache();
    const minute = Math.floor(Date.now() / 60000);
    const pb = 'vp' + minute + ':' + post, ab = 'va' + minute;
    const pc = Number(cache.get(pb) || 0), ac = Number(cache.get(ab) || 0);
    if (pc >= MAX_VIEWS_PER_POST_PER_MIN || ac >= MAX_VIEWS_PER_MIN) return { ok: false, error: 'too many requests' };
    cache.put(pb, String(pc + 1), 120);
    cache.put(ab, String(ac + 1), 120);

    const sh = getViewsSheet_();
    const last = sh.getLastRow();
    let row = 0;
    if (last > 1) {
      const f = sh.getRange(2, 1, last - 1, 1).createTextFinder(post).matchEntireCell(true).findNext();
      if (f) row = f.getRow();
    }
    if (row) {
      const cell = sh.getRange(row, 2);
      cell.setValue((Number(cell.getValue()) || 0) + 1);
    } else {
      if (last >= MAX_VIEW_ROWS) return { ok: false, error: 'full' };
      sh.appendRow([post, 1]);
    }
  } finally {
    lock.releaseLock();
  }
  return { ok: true };
}

/** 글별 조회수·댓글수. 응답 예: {ok:true, stats:{'/blog/…/':{v:12,c:3}}} */
function statsResponse_() {
  const cache = CacheService.getScriptCache();
  const hit = cache.get('stats');
  if (hit) return ContentService.createTextOutput(hit).setMimeType(ContentService.MimeType.JSON);

  const stats = {};
  const at = function (post) { return stats[post] || (stats[post] = { v: 0, c: 0 }); };

  const vs = getViewsSheet_();
  const vn = vs.getLastRow() - 1;
  if (vn > 0) {
    vs.getRange(2, 1, vn, 2).getValues().forEach(function (r) {
      if (POST_URL_RE.test(String(r[0]))) at(String(r[0])).v = Number(r[1]) || 0;
    });
  }
  const cs = getSheet_();
  const cn = cs.getLastRow() - 1;
  if (cn > 0) {
    cs.getRange(2, 1, cn, HEADERS.length).getValues().forEach(function (r) {
      if (r[5] !== true && POST_URL_RE.test(String(r[1]))) at(String(r[1])).c += 1;
    });
  }
  const body = JSON.stringify({ ok: true, stats: stats });
  cache.put( 'stats', body, STATS_CACHE_SEC);
  return ContentService.createTextOutput(body).setMimeType(ContentService.MimeType.JSON);
}

/* ======================== 발행 (관리자 전용) ======================== */

/** 길이가 달라도 비교 시간이 거의 일정하도록 */
function safeEqual_(a, b) {
  a = String(a); b = String(b);
  let diff = a.length ^ b.length;
  const n = Math.max(a.length, b.length);
  for (let i = 0; i < n; i++) diff |= (a.charCodeAt(i) || 0) ^ (b.charCodeAt(i) || 0);
  return diff === 0;
}

/** 관리자 키 확인. 틀린 시도가 많으면 10분간 잠근다. 반환: 'ok' | 'admin disabled' | 'locked' | 'unauthorized' */
function checkAdmin_(key) {
  const adminKey = PropertiesService.getScriptProperties().getProperty('ADMIN_KEY');
  if (!adminKey) return 'admin disabled';
  const cache = CacheService.getScriptCache();
  const bucket = 'af' + Math.floor(Date.now() / 600000);
  const fails = Number(cache.get(bucket) || 0);
  if (fails >= MAX_ADMIN_FAILS) return 'locked';
  if (typeof key !== 'string' || !safeEqual_(key, adminKey)) {
    cache.put(bucket, String(fails + 1), 900);
    return 'unauthorized';
  }
  return 'ok';
}

function ghConf_() {
  const p = PropertiesService.getScriptProperties();
  return {
    token: p.getProperty('GITHUB_TOKEN'),
    repo: p.getProperty('GITHUB_REPO') || DEFAULT_REPO,
    branch: p.getProperty('GITHUB_BRANCH') || DEFAULT_BRANCH,
    name: p.getProperty('COMMIT_NAME') || DEFAULT_COMMIT_NAME,
    email: p.getProperty('COMMIT_EMAIL') || DEFAULT_COMMIT_EMAIL,
  };
}

function gh_(conf, method, apiPath, payload) {
  const opt = {
    method: method,
    muteHttpExceptions: true,
    headers: {
      Authorization: 'Bearer ' + conf.token,
      Accept: 'application/vnd.github+json',
      'X-GitHub-Api-Version': '2022-11-28',
    },
  };
  if (payload) {
    opt.contentType = 'application/json';
    opt.payload = JSON.stringify(payload);
  }
  const res = UrlFetchApp.fetch(GH_API + apiPath, opt);
  let body = {};
  try { body = JSON.parse(res.getContentText()); } catch (err) { /* 본문 없음 */ }
  return { code: res.getResponseCode(), body: body };
}

function contentsPath_(conf, path) {
  return '/repos/' + conf.repo + '/contents/' + path.split('/').map(encodeURIComponent).join('/');
}

function ghError_(r) {
  const code = r.code;
  let error = 'github error';
  if (code === 401 || code === 403) error = 'github auth failed';
  else if (code === 404) error = 'not found';
  else if (code === 409 || code === 422) error = 'conflict';
  return { ok: false, error: error, status: code, detail: String((r.body && r.body.message) || '').slice(0, 160) };
}

function putFile_(conf, path, contentB64, message, sha) {
  const payload = {
    message: message,
    content: contentB64,
    branch: conf.branch,
    committer: { name: conf.name, email: conf.email },
    author: { name: conf.name, email: conf.email },
  };
  if (sha) payload.sha = sha;
  const r = gh_(conf, 'PUT', contentsPath_(conf, path), payload);
  if (r.code !== 200 && r.code !== 201) return ghError_(r);
  return { ok: true, path: path, sha: r.body.content && r.body.content.sha };
}

function handleAdmin_(d) {
  const auth = checkAdmin_(d.key);
  if (auth !== 'ok') return { ok: false, error: auth };
  const conf = ghConf_();
  if (!conf.token) return { ok: false, error: 'GITHUB_TOKEN not set' };

  switch (String(d.action)) {
    case 'list': {
      const r = gh_(conf, 'GET', contentsPath_(conf, '_posts') + '?ref=' + encodeURIComponent(conf.branch));
      if (r.code === 404) return { ok: true, posts: [] };
      if (r.code !== 200 || !Array.isArray(r.body)) return ghError_(r);
      const posts = r.body
        .filter(f => f.type === 'file' && POST_PATH_RE.test(f.path))
        .map(f => ({ path: f.path, name: f.name, sha: f.sha }))
        .sort((a, b) => (a.name < b.name ? 1 : -1));
      return { ok: true, posts: posts };
    }

    case 'get': {
      const path = String(d.path || '');
      if (!POST_PATH_RE.test(path)) return { ok: false, error: 'bad path' };
      const r = gh_(conf, 'GET', contentsPath_(conf, path) + '?ref=' + encodeURIComponent(conf.branch));
      if (r.code !== 200 || !r.body.content) return ghError_(r);
      const text = Utilities.newBlob(Utilities.base64Decode(String(r.body.content).replace(/\s/g, ''))).getDataAsString('UTF-8');
      return { ok: true, path: path, sha: r.body.sha, content: text };
    }

    case 'put': {
      const path = String(d.path || '');
      const content = String(d.content == null ? '' : d.content);
      if (!POST_PATH_RE.test(path)) return { ok: false, error: 'bad path' };
      if (!content.trim() || content.length > MAX_POST_CHARS) return { ok: false, error: 'bad content' };
      const sha = d.sha ? String(d.sha) : '';
      if (sha && !/^[0-9a-f]{40}$/.test(sha)) return { ok: false, error: 'bad sha' };
      const message = (clean_(d.message, 100).replace(/^'/, '') || (sha ? 'post: 수정' : 'post: 새 글'));
      const b64 = Utilities.base64Encode(Utilities.newBlob(content).getBytes());
      return putFile_(conf, path, b64, message, sha);
    }

    case 'image': {
      const path = String(d.path || '');
      const b64 = String(d.b64 || '');
      if (!IMAGE_PATH_RE.test(path)) return { ok: false, error: 'bad path' };
      if (!b64 || b64.length > MAX_IMAGE_B64 || /[^A-Za-z0-9+\/=]/.test(b64)) return { ok: false, error: 'bad image' };
      if (!looksLikeImage_(b64)) return { ok: false, error: 'bad image' };
      return putFile_(conf, path, b64, 'img: ' + path.split('/').pop());
    }

    default:
      return { ok: false, error: 'unknown action' };
  }
}

/** 파일 머리 몇 바이트로 JPEG/PNG/WebP/GIF 여부만 확인 */
function looksLikeImage_(b64) {
  let bytes;
  try { bytes = Utilities.base64Decode(b64.slice(0, 16)); } catch (err) { return false; }
  const u = bytes.map(b => (b + 256) % 256);
  const isJpeg = u[0] === 0xff && u[1] === 0xd8;
  const isPng = u[0] === 0x89 && u[1] === 0x50 && u[2] === 0x4e && u[3] === 0x47;
  const isGif = u[0] === 0x47 && u[1] === 0x49 && u[2] === 0x46;
  const isWebp = u[0] === 0x52 && u[1] === 0x49 && u[2] === 0x46 && u[3] === 0x46 && u[8] === 0x57 && u[9] === 0x45 && u[10] === 0x42 && u[11] === 0x50;
  return isJpeg || isPng || isGif || isWebp;
}
