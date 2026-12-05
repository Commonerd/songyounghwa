# songnote 블로그 운영 메모

주소: https://commonerd.github.io/songyounghwa/blog/

## 1. 새 글 쓰기
`_posts/YYYY-MM-DD-제목.md` 파일을 만들고 push하면 몇 분 뒤 반영됩니다.

    ---
    layout: blog-post
    title: 글 제목
    tags: [태그1, 태그2]
    summary: 이 글이 무엇을 말하는지 한두 문장으로. (검색 결과와 AI 요약에 쓰입니다)
    ---
    본문…

### 검색·생성형 AI에 잘 잡히는 글 쓰기
- **`summary`는 반드시 적기**: 글의 결론을 먼저 한두 문장으로. 검색 설명과 AI 인용 후보 문장이 됩니다.
- **제목은 구체적으로**: "일상 기록"보다 "교토 3박 4일 버스 노선 정리"처럼 질문에 답이 되는 제목.
- **소제목(`##`, `###`)으로 구조화**하고, 한 소제목 아래에는 한 가지 주제만.
- **출처·날짜·수치를 본문에 명시**: AI는 근거가 분명한 문장을 인용합니다. 고친 글은 `last_modified_at: 2026-12-20` 를 헤더에 추가.
- **중요한 내용은 이미지가 아니라 텍스트로.** 이미지에는 `![구체적인 설명](…)` 대체 텍스트를 붙입니다.
- 댓글은 JS로 불러오므로 검색·AI에 읽히지 않습니다. 글에 꼭 필요한 내용은 본문에 쓰세요.

## 2. 앱스크립트 준비 (댓글 + 웹에서 글쓰기 공용)
한 번만 하면 됩니다. 앱스크립트 하나가 댓글 저장과 글 발행을 모두 처리합니다.

1. 새 구글시트를 만듭니다(닉네임 전용 구글 계정 권장).
2. **확장 프로그램 → Apps Script**에 `blog/apps-script.gs` 내용을 붙여 넣고 저장합니다.
3. **GitHub 토큰 만들기** (글쓰기용): GitHub → Settings → Developer settings → Personal access tokens → **Fine-grained tokens** → Generate
   - Repository access: **Only select repositories** → 이 사이트 저장소 하나만
   - Permissions → Repository permissions → **Contents: Read and write** (나머지는 No access)
   - 만료일은 짧게(예: 90일) 잡고, 만료 전에 새로 만들어 교체합니다.
4. **프로젝트 설정 → 스크립트 속성**에 추가합니다.
   - `ADMIN_KEY` = 길고 임의의 문자열(40자 이상). 댓글의 "글쓴이" 표시와 글쓰기 로그인에 쓰입니다.
   - `GITHUB_TOKEN` = 위에서 만든 토큰
   - (선택) `GITHUB_REPO`(기본 `Commonerd/songyounghwa`), `GITHUB_BRANCH`(기본 `master`), `COMMIT_NAME`, `COMMIT_EMAIL`(기본은 noreply 주소)
5. 편집기에서 함수 `setup`을 실행하고 권한을 승인합니다(시트 `comments` 탭 생성 + 외부 요청 권한 승인).
6. **배포 → 새 배포 → 웹 앱**: 실행 사용자 `나`, 액세스 권한 `모든 사용자` → 나오는 `…/exec` URL을 복사합니다.
7. 루트 `_config.yml`의 `comments_endpoint: ""`에 그 URL을 넣고 push합니다. 비워 두면 댓글창과 글쓰기 화면이 모두 꺼집니다.

스크립트를 수정한 뒤에는 **배포 관리 → 새 버전**으로 다시 배포해야 반영됩니다. 코드에 새 권한이 필요해지면 `setup`을 다시 실행해 승인하세요.

## 3. 웹에서 글쓰기
`https://commonerd.github.io/songyounghwa/blog/write/` (메뉴에는 없습니다. 즐겨찾기 해 두세요. 검색엔진에는 `noindex`입니다.)

1. `ADMIN_KEY`를 입력하고 **연결**합니다. 키는 메모리에만 있어 새로고침하면 다시 입력해야 합니다.
2. 제목, 요약, 태그, 본문(마크다운)을 쓰고 **발행**을 누릅니다. 1~2분 뒤 사이트에 반영됩니다.
3. **사진**: 파일을 고르면 브라우저에서 1600px 이하로 줄이고 다시 저장하면서 **EXIF(GPS 포함)를 지운 뒤** 올리고, 본문에 이미지 코드를 넣습니다. 파일명은 난수로 바뀝니다.
4. **기존 글 수정**: 위쪽 목록에서 글을 고르면 불러옵니다. 저장하면 `last_modified_at`이 오늘 날짜로 바뀝니다. 주소(슬러그)는 바꿀 수 없습니다.
5. 새 글 초안은 이 기기 브라우저에 자동 저장됩니다(키는 저장하지 않음).

보안 메모
- 글쓰기 화면 자체는 공개 주소지만, **키 없이는 아무것도 못 합니다.** 키를 10분에 10번 틀리면 10분간 잠깁니다.
- 앱스크립트는 `_posts/YYYY-MM-DD-슬러그.md`와 `blog/assets/img/…` 경로만 쓸 수 있게 막아 두었습니다. 다른 파일은 건드릴 수 없습니다.
- 키가 의심스럽게 노출되면 스크립트 속성의 `ADMIN_KEY`를 바꾸세요. GitHub 토큰이 노출되면 GitHub에서 바로 폐기하세요.

### 댓글 관리
- 시트 `comments` 탭의 `hidden` 칸을 체크하면 화면에서 사라집니다(최대 30초 뒤 반영). 기록은 남습니다.
- 스팸 방지: 허니팟, 3초 미만 제출 차단, 링크 차단, 같은 내용 반복 차단, 글당 분당 10건 제한.
- 한계: 로그인이 없어 이름 사칭은 막을 수 없습니다.

## 4. 검색엔진 등록 (직접 해야 함)
| 서비스 | 할 일 |
|---|---|
| **Google Search Console** | URL 접두어 속성 `https://commonerd.github.io/songyounghwa/` 추가 → 소유 확인(HTML 파일 방식이 기존 파일을 수정하지 않아 편함) → 사이트맵 `sitemap.xml` 제출 |
| **Bing Webmaster Tools** | 같은 방식으로 등록. ChatGPT 검색 등 일부 AI 검색이 Bing 색인을 활용하므로 중요합니다. |
| **네이버 서치어드바이저** | 사이트 등록 → 소유 확인 → 사이트맵 제출 |

사이트맵 주소: https://commonerd.github.io/songyounghwa/sitemap.xml (블로그 글과 포트폴리오·AI 리서치 보고서 HTML 포함)

## 5. 알아둘 점
- **`robots.txt`는 도메인 루트(`commonerd.github.io/robots.txt`)에서만 읽힙니다.** 이 저장소의 하위 경로(`/songyounghwa/`)에 두면 무시되므로 만들지 않았습니다. 기본값은 "모두 허용"이라 검색·AI 크롤러가 막히지 않습니다. AI 크롤러(GPTBot, ClaudeBot, PerplexityBot 등)를 제어하려면 `commonerd.github.io` 사용자 사이트 저장소가 따로 필요합니다.
- **`llms.txt`는 넣지 않았습니다.** 주요 AI 검색이 실제로 활용한다고 확인된 바가 없습니다.
- 작성자 표기는 닉네임(`songnote`)으로 되어 있습니다. 실명은 구조화 데이터에 넣지 않았습니다.
