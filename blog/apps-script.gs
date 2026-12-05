/** @OnlyCurrentDoc */
/**
 * 블로그 댓글 API (blog-comments-api)
 * 구글시트의 확장 프로그램 → Apps Script에 붙여 넣어 사용. (설정 방법은 blog/README.md 참고)
 * 댓글은 덮어쓰지 않고 한 줄씩 쌓는다. 시트의 hidden 칸을 체크하면 화면에서 사라진다(삭제 아님).
 */
const SHEET_NAME = 'comments';
const HEADERS = ['time', 'post', 'name', 'text', 'official', 'hidden'];
const MAX_NAME = 20;
const MAX_TEXT = 1000;
const MIN_TEXT = 2;
const MIN_FILL_MS = 3000;          // 폼이 열린 뒤 이보다 빨리 제출하면 봇으로 간주
const MAX_PER_POST_PER_MIN = 10;   // 글 하나당 분당 저장 횟수
const MAX_WRITES_PER_MIN = 120;    // 전체 분당 저장 횟수 (글별 제한과 별개의 안전장치)
const LIST_CACHE_SEC = 30;         // 목록 응답 캐시(초). 숨김 처리는 최대 이만큼 늦게 반영된다.

/** 처음 한 번 편집기에서 실행: 시트와 머리글 생성 + 권한 승인 */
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

/** 읽기: ?post=글ID → 숨기지 않은 댓글 목록(오래된 순) */
function doGet(e) {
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

/** 쓰기: {post, name, text, website(허니팟), t(폼 열린 뒤 경과 ms), key?} */
function doPost(e) {
  let d;
  try {
    d = JSON.parse(e.postData.contents);
  } catch (err) {
    return json_({ ok: false, error: 'bad json' });
  }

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

  // 선택: 프로젝트 설정 → 스크립트 속성에 ADMIN_KEY를 넣으면, 같은 키로 쓴 댓글은 "글쓴이" 표시
  const adminKey = PropertiesService.getScriptProperties().getProperty('ADMIN_KEY');
  const official = !!adminKey && d.key === adminKey;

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
