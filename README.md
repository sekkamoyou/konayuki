**한국어** · [English](README.en.md)

# Konayuki

Twitch, CHZZK, YouTube Live를 지원하는 채팅 명령어 봇 및 로컬 대시보드입니다.

![Konayuki 대시보드](docs/dashboard.png)

## 빠른 시작

### 소스에서 실행

Node.js 22.12 이상이 필요합니다. Windows 릴리스는 Node.js 24로 빌드합니다.

소스에서 설치할 때는 npm 11.16.0 이상을 권장합니다. 이 버전부터 `package.json`의 `allowScripts` 설정으로 `better-sqlite3`의 설치 스크립트만 건너뜁니다. Windows x64와 macOS Apple Silicon에서는 패키지에 포함된 SQLite 바이너리를 사용합니다.

```bash
npm ci
cp .env.example .env
node -e "console.log(require('node:crypto').randomBytes(32).toString('hex'))"
```

마지막 명령의 출력으로 `.env`의 `DASHBOARD_TOKEN`을 바꿉니다. 예시 토큰으로는 실행할 수 없습니다.

```bash
npm run build:web
npm run dev
```

브라우저에서 `http://localhost:3117`을 열어 토큰을 입력합니다. 상단의 플랫폼 현황을 누르면 계정 설정이 열립니다. 모바일에서는 설정할 플랫폼을 누릅니다. 포트를 바꾸려면 `.env`에서 `DASHBOARD_PORT`를 설정합니다. [.env.example](.env.example)

macOS에서 로그인 시 시작하도록 설정하려면 `npm run build`를 실행한 뒤 `bash scripts/install-service.sh`로 LaunchAgent를 등록합니다. 등록을 제거하려면 `bash scripts/install-service.sh --uninstall`을 실행합니다.

### Windows 배포본 실행

1. GitHub Releases에서 Windows x64 ZIP을 내려받아 압축을 풉니다. 릴리스 ZIP에는 `node.exe`가 들어 있습니다.
2. `.env.example`을 `.env`로 복사하고 `DASHBOARD_TOKEN`을 긴 랜덤 문자열로 바꿉니다.
3. `konayuki.vbs`를 실행하면 봇이 콘솔 창 없이 시작됩니다. 콘솔 출력을 바로 보려면 `start.bat`을 실행합니다.
4. 브라우저에서 `http://localhost:3117`을 열어 토큰을 입력합니다.

`install-service.bat`은 Windows 작업 스케줄러에 로그인 시 자동 시작을 등록합니다. 실패 시 1분 간격으로 재시작을 시도합니다. 등록을 제거하려면 `install-service.bat -Uninstall`을 실행합니다. 백그라운드 출력은 `logs\konayuki.log`에서 확인할 수 있습니다.

## 플랫폼 설정

각 플랫폼의 **설정 방법**에서 앱 등록과 자격증명 입력 절차를 확인할 수 있습니다. 대시보드에 저장한 자격증명이 필드별로 우선하고, 저장값이 없는 필드에는 해당 `.env` 설정이 적용됩니다.

### Twitch

OAuth 앱을 만든 뒤 카드에 표시된 리디렉션 URI를 등록합니다. 기본 포트에서는 `http://localhost:3117/oauth/twitch`입니다. 대시보드에 Client ID, Client Secret, 방송 채널 로그인명을 저장하고 **연결**을 눌러 봇 계정으로 인증합니다. [Twitch Developer Console](https://dev.twitch.tv/console)

### CHZZK

방송 채널 ID를 입력합니다. 채팅에 응답하려면 방송 본계정과 분리한 봇 계정의 네이버 로그인 쿠키 `NID_AUT`와 `NID_SES`를 저장한 뒤 **재연결**을 누릅니다. 쿠키는 로그인 검증이 성공한 뒤에 저장되며, 쿠키 없이 채널을 설정하면 읽기 전용으로 연결합니다.

쿠키 방식은 CHZZK 비공식 API를 사용합니다. 계정 보호조치 위험이 있으며 API 변경으로 연결이 중단될 수 있습니다. 방송 본계정의 쿠키는 사용하지 마세요.

### YouTube

Google Cloud 프로젝트에서 YouTube Data API v3를 활성화하고 **데스크톱 앱** OAuth 클라이언트를 만듭니다. 카드에 Client ID와 Client Secret을 저장하고 **연결**을 눌러 시스템 브라우저에서 승인합니다. 기본 콜백 주소는 `http://127.0.0.1:3119/oauth/youtube`입니다. 외부 사용자용 동의 화면이 테스트 상태면 이 연동의 갱신 토큰은 7일 후에 만료됩니다. 필요하면 동의 화면을 프로덕션으로 전환하고 대시보드에서 다시 인증합니다. [Google Cloud 콘솔](https://console.cloud.google.com/) · [데스크톱 OAuth 안내](https://developers.google.com/identity/protocols/oauth2/native-app#redirect-uri_loopback) · [토큰 만료 안내](https://developers.google.com/identity/protocols/oauth2#expiration)

#### 수신과 쿼터

- 인증 후 YouTube 수신을 켜면 활성 방송을 분 단위로 탐색합니다. 새 방송은 자동으로 수신합니다. **YouTube 스트림** 패널에서 특정 방송을 제외하면 그 방송 하나만 남았을 때도 제외 상태와 선택 패널을 유지합니다. 수신을 끄면 방송 탐색과 채팅 폴링이 중지됩니다.
- `YOUTUBE_POLLING_ENABLED`는 DB에 설정이 없을 때 기본값을 정합니다. 저장된 대시보드 토글이 우선합니다.
- 이 연동이 쓰는 YouTube Data API 엔드포인트의 기본 공유 할당량은 Google Cloud 프로젝트당 하루 10,000 units입니다. `YOUTUBE_POLL_MIN_MS`의 기본값은 20,000ms이고, API가 더 긴 간격을 요구하면 그 간격을 따릅니다. 동시 시청자 수 표시를 켜면 활성 방송을 탐색할 때 시청자 수 조회가 추가됩니다. [YouTube API 할당량](https://developers.google.com/youtube/data/guides/quota_and_compliance_audits)
- 대시보드는 태평양시 자정 기준으로 방송 탐색과 채팅 폴링 등 호출을 집계해 사용량을 추정합니다. 방송 탐색은 호출당 1 unit, 채팅 읽기는 호출당 5 units로 계산합니다. 20초 간격으로 채팅방 하나를 폴링하면 읽기만 시간당 약 900 units로 추산됩니다. 실제 사용량은 Google Cloud 콘솔의 할당량 페이지에서 확인할 수 있습니다.
- 날짜별 사용량 추정치를 SQLite에 저장해 재시작해도 집계를 이어 갑니다. 일시적인 오류가 나면 재시도 간격을 늘리고, API에서 일일 쿼터 소진을 알리면 태평양시 날짜가 바뀔 때까지 수신을 멈춥니다. 인증 만료 시 계정을 다시 연결하세요.

#### 이용약관과 개인정보

Konayuki의 YouTube 연동을 사용할 때는 YouTube 서비스 약관이 적용됩니다. Google이 처리하는 데이터에는 Google 개인정보처리방침이 적용됩니다. [YouTube 서비스 약관](https://www.youtube.com/t/terms) · [Google 개인정보처리방침](https://policies.google.com/privacy)

봇은 YouTube Data API로 방송 정보와 채팅을 조회하고 명령어 응답과 예약한 메시지를 YouTube로 전송합니다. 최근 수신 채팅은 대시보드 메모리에 표시되며, `DEBUG`를 켜면 작성자와 메시지가 로컬 실행 로그에 남을 수 있습니다. **연결 해제**는 대시보드에 저장된 YouTube 자격증명과 로컬 OAuth 토큰을 삭제합니다. Google에 부여한 앱 권한은 Google 계정에서 철회할 수 있습니다. [Google 계정 권한 관리](https://security.google.com/settings/security/permissions)

## 대시보드

- **라이브 채팅** — 연결된 플랫폼에서 받은 최근 메시지 최대 120개를 표시하고, 플랫폼 필터와 시간 표시를 제공합니다.
- **커스텀 명령어** — 트리거, 쉼표로 구분한 별칭, 응답, 쿨다운, 권한, 동작 플랫폼을 지정합니다. 응답에 `{author}`, `{platform}`, `{args}`, `{channel}`을 넣을 수 있습니다. 저장 즉시 반영됩니다. 기본 명령어를 포함해 다른 명령어의 이름이나 별칭과 겹치면 저장할 수 없습니다.
- **기본 명령어** — 기본 명령어를 활성화하거나 비활성화할 수 있습니다. `!echo`는 기본 접두사 `!`를 사용하는 경우의 표기이며 방송자와 모더레이터만 실행할 수 있습니다.
- **설정** — 명령어 접두사, 플랫폼 활성화, YouTube 수신, 동시 시청자 수 표시를 관리합니다. 플랫폼 활성화 설정은 다음 시작 또는 해당 플랫폼 재연결 시 적용됩니다.
- **화면** — 다크·라이트 모드와 모바일 레이아웃을 지원합니다. Chrome 또는 Edge에서 앱 설치 메뉴가 표시되면 대시보드를 앱으로 설치할 수 있습니다.

### 명령어 테스트와 백업

**명령어 테스트**에서 채팅 내용, 작성자, 채널 ID, 플랫폼과 권한을 지정하면 저장한 명령어의 응답을 확인할 수 있습니다. 실제 채팅을 보내거나 실행 중인 봇의 쿨다운을 사용하지 않습니다.

**백업 및 복원**에서 커스텀 명령어, 기본 명령어 활성 상태와 설정을 JSON으로 저장합니다. 계정 자격증명, 토큰, 사용량과 예약은 제외합니다. 복원은 기존 명령어와 설정을 교체하므로 먼저 현재 상태를 백업하세요. 형식 오류나 이름 충돌이 있으면 전체 복원을 거부합니다. 이전 버전에서 이름이 겹친 경우 중복을 정리하고 다시 백업하세요.

### 예약 메시지

**예약 메시지**에서 채팅방, 전송할 내용(최대 200자), 첫 전송 시각을 지정하고 확인합니다. 반복 간격은 분 단위이며 0이면 한 번 전송합니다. 시간을 입력한 기기의 현지 시각을 사용합니다. 예약은 SQLite에 저장되며 취소하려면 목록에서 삭제합니다.

- 봇이 활성 상태이고 채팅 전송이 가능해야 합니다. Twitch와 CHZZK는 방송이 꺼져 있어도 채팅방에 연결돼 있으면 전송합니다. YouTube는 선택한 방송의 채팅방에만 전송합니다.
- 5초마다 예약을 확인합니다. 대기 상태에서 도래한 예약과 1분 이상 지난 예약은 건너뜁니다. 실패한 전송은 중복을 피하기 위해 재시도하지 않습니다. 반복 예약은 다음 시각에 다시 실행합니다.
- 명령어 응답과 예약은 플랫폼별로 전송 대기열을 공유합니다. 처음 2건을 바로 처리하고 1.5초마다 1건씩 전송 여유를 회복합니다. 최대 10건까지 대기하며 연결이 끊기면 남은 대기열을 비웁니다.

## 로컬 보안

대시보드는 `127.0.0.1`과 사용 가능한 경우 `::1`에 바인딩됩니다. API 접근에는 `DASHBOARD_TOKEN`이 필요하며 브라우저는 입력한 토큰을 해당 대시보드 주소의 로컬 저장소에 보관합니다.

Client Secret과 CHZZK 로그인 쿠키는 `data/konayuki.db`, OAuth 토큰은 `.tokens/`에 평문으로 저장됩니다. `.env`에 직접 설정한 값도 평문입니다. 공유 계정이나 클라우드 동기화 폴더에서의 실행을 피하고, 해당 파일이나 로그를 공유하기 전에 비밀 값과 채팅 내용을 가리세요. `DEBUG`를 켜면 채팅 작성자와 메시지 본문이 실행 출력에 기록되며 백그라운드 실행 스크립트는 그 출력을 로컬 로그에 저장합니다. [보안 정책 및 취약점 제보](SECURITY.md)

백그라운드 실행 시 로그 파일마다 5 MiB 단위로 순환하며 이전 파일은 3개까지 보관합니다. macOS에서는 오류를 `logs/konayuki.err.log`에 따로 기록합니다. 이전 버전의 LaunchAgent를 사용 중이라면 빌드 후 `bash scripts/install-service.sh`로 한 번 다시 등록하면 새 로그 정책이 적용됩니다.

## 개발과 배포

```bash
npm run dev
npm run typecheck
npm test
npm run build
```

UI를 개발할 때는 봇을 실행한 상태에서 별도 터미널에 `npm run dev:web`을 실행합니다. Vite가 `/api` 요청을 로컬 봇에 프록시합니다. 기본값이 아닌 포트를 사용한다면 Vite를 시작하는 셸에도 같은 `DASHBOARD_PORT`를 설정합니다.

`src/`에는 플랫폼 어댑터, 명령어 라우터, 대시보드 REST/SSE 서버가 있습니다. `web/`은 React 대시보드이고 `scripts/`는 패키징과 자동 시작 등록을 담당합니다.

```bash
npm run package
npm run package -- --no-runtime
```

패키징은 Windows와 macOS에서 Windows x64 ZIP을 `build/`에 생성합니다. 기본 ZIP에는 Node.js와 런타임 의존성, 대시보드 빌드, 실행 스크립트, 라이선스가 들어 있습니다. `--no-runtime` ZIP을 사용하려면 Windows에 Node.js 22.12 이상을 설치합니다.

GitHub Actions는 `v`로 시작하는 태그가 푸시되면 Windows에서 ZIP을 만들고 압축 해제와 기동을 검사한 뒤 GitHub Releases에 첨부합니다. 수동 실행에서는 Actions 아티팩트까지 생성합니다. [릴리스 워크플로](.github/workflows/release.yml)

## 라이선스 및 고지

Konayuki는 MIT 라이선스로 배포합니다. 소스와 Windows ZIP에 포함되는 라이선스의 위치는 제3자 고지에서 확인할 수 있습니다. [MIT 라이선스](LICENSE) · [제3자 고지](THIRD_PARTY_NOTICES.md)

Konayuki는 독립 프로젝트입니다. Twitch Interactive, NAVER/CHZZK, Google/YouTube와 제휴 또는 공식 승인 관계가 없습니다. 서비스 이름과 로고에 관한 상표권은 각 권리자에게 있습니다.
