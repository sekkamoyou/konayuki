// 설치형 앱(PWA) 조건을 충족시키기 위한 최소 서비스워커.
//
// 일부러 아무것도 캐시하지 않는다:
// - 봇과 대시보드가 같은 로컬 머신에 있으므로 오프라인 캐시가 의미 없다.
// - 상태·명령어 API 응답을 캐시하면 낡은 값이 보이는 버그가 생긴다.
// fetch 핸들러는 존재하지만 respondWith 를 하지 않아 브라우저 기본 동작으로 통과된다.
self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (event) => event.waitUntil(self.clients.claim()));
self.addEventListener("fetch", () => {});
