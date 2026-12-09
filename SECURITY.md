[English](SECURITY.en.md)

# 보안 정책

## 로컬 접근 경계

대시보드는 `127.0.0.1`과 사용 가능한 경우 `::1`에만 바인딩됩니다. 설정한 포트에서 루프백 호스트만 허용하며, 대시보드 API에는 `DASHBOARD_TOKEN`이 필요합니다. 토큰을 비워 두면 대시보드가 시작되지 않고, `.env.example`의 기본 예시 토큰을 쓰면 실행이 중단됩니다.

길고 고유한 랜덤 토큰을 사용하고, 역방향 프록시나 포트 포워딩으로 대시보드를 외부에 공개하지 마세요. 브라우저는 토큰을 해당 대시보드 주소의 로컬 저장소에 보관합니다. 탭을 닫기 전에 상단의 **연결 해제**를 누르면 브라우저에 저장한 토큰이 지워집니다.

## 자격증명과 로그

- Client Secret과 CHZZK 쿠키는 `data/konayuki.db`, Twitch·YouTube OAuth 토큰은 `.tokens/`에 평문으로 저장됩니다. `.env`에 설정한 비밀 값도 평문입니다. 공유 폴더, 클라우드 동기화 폴더, 공개 백업에 이 파일을 두지 마세요.
- CHZZK의 `NID_AUT`와 `NID_SES`는 네이버 로그인 자격증명입니다. 방송 본계정과 분리된 봇 계정의 쿠키를 사용하고, 공유하거나 유출했다면 해당 네이버 세션을 종료한 뒤 새 쿠키로 교체하세요.
- YouTube 카드의 **연결 해제**로 로컬 토큰과 대시보드에 저장한 자격증명을 지울 수 있습니다. 권한을 철회하려면 Google 계정에서 앱 액세스를 삭제하세요. `.env`에 직접 입력한 자격증명은 그 파일에서도 제거해야 합니다. [Google 계정 권한 관리](https://security.google.com/settings/security/permissions)
- `DEBUG`를 켜면 채팅 작성자와 메시지가 실행 출력에 기록되고 실행 방식에 따라 `logs/`에 남습니다. 이슈나 취약점 제보에 첨부하는 로그와 캡처에서 토큰, 쿠키, 시크릿, 채팅 내용을 가리세요.

## 취약점 제보

GitHub 저장소의 **Security and quality** 탭에서 **Report a vulnerability**를 선택해 비공개로 제보하세요. 영향받는 버전이나 커밋, 운영체제와 Node.js 버전, 영향 범위, 비밀 값을 제거한 재현 정보를 포함해 주세요. [GitHub 비공개 제보 안내](https://docs.github.com/en/code-security/how-tos/report-and-fix-vulnerabilities/report-privately)

비공개 제보 버튼이 없다면 공개 이슈에는 비공개 연락 방법을 요청하는 내용만 남겨 주세요. 취약점 상세와 재현 자료는 비공개 경로에서 공유해 주세요.
