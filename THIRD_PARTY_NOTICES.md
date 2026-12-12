# 제3자 고지 / Third-party notices

아래는 Konayuki 소스나 Windows 배포 ZIP에 포함되는 제3자 구성요소입니다. Konayuki 자체의 라이선스는 저장소와 ZIP의 루트에 있습니다. [Konayuki MIT 라이선스 / MIT License](LICENSE)

The sections below cover third-party components included in the Konayuki source or Windows ZIP. Konayuki's own license is at the root of both distributions.

## neyuki

배포 CSS인 `tokens.css`, `type.css`, `primitives.css`를 neyuki 0.3.1의 `fc72750` 커밋에서 가져왔습니다. 저작권은 2026 Inho Kim에게 있으며 MIT 라이선스를 따릅니다. 소스에는 `web/public/neyuki-license.txt`, ZIP에는 `THIRD_PARTY_LICENSES/NEYUKI-LICENSE.txt`가 포함됩니다.

The `tokens.css`, `type.css`, and `primitives.css` files come from neyuki 0.3.1, commit `fc72750`. Copyright © 2026 Inho Kim. MIT license. A copy of the license is included as `web/public/neyuki-license.txt` in source and `THIRD_PARTY_LICENSES/NEYUKI-LICENSE.txt` in the ZIP. [neyuki](https://github.com/sekkamoyou/neyuki) · [Pinned source](https://github.com/sekkamoyou/neyuki/tree/fc72750d5cc2c18e39199e42485241a6b7191963/css)

## Pretendard JP

대시보드는 Pretendard JP 가변 글꼴의 WOFF2 서브셋을 번들에 포함합니다. 저작권은 2021 Kil Hyung-jin에게 있으며 `Pretendard JP`는 예약 글꼴 이름입니다. SIL Open Font License 1.1 전문은 설치된 npm 패키지의 `dist/LICENSE.txt`와 ZIP의 `THIRD_PARTY_LICENSES/PRETENDARD-JP-OFL-1.1.txt`에 있습니다.

The dashboard bundles WOFF2 subsets of the Pretendard JP variable font. Copyright © 2021 Kil Hyung-jin. `Pretendard JP` is a Reserved Font Name. The full SIL Open Font License 1.1 is available in the installed npm package at `dist/LICENSE.txt` and in the ZIP at `THIRD_PARTY_LICENSES/PRETENDARD-JP-OFL-1.1.txt`. [Pretendard](https://github.com/orioncactus/pretendard)

## Simple Icons

대시보드의 Twitch와 YouTube 아이콘은 `simple-icons`에서 가져왔습니다. 패키지의 CC0 1.0 고지는 웹 번들 라이선스 목록에 포함됩니다. 아이콘에 표시된 상표의 권리는 각 권리자에게 있습니다.

The dashboard uses Twitch and YouTube artwork from `simple-icons`. The web bundle notices include the package's CC0 1.0 text. The marks depicted in the icons belong to their respective owners. [Simple Icons license](https://github.com/simple-icons/simple-icons/blob/develop/LICENSE.md)

## 웹 번들 / Web bundle

React, React DOM, Scheduler는 MIT, Lucide React는 ISC 라이선스를 따릅니다. Lucide의 라이선스 파일에는 Feather에서 유래한 아이콘에 대한 MIT 고지도 있습니다. Vite가 생성한 버전별 목록은 빌드의 `web/dist/bundled-js-licenses.md`와 ZIP의 `THIRD_PARTY_LICENSES/WEB-BUNDLE-LICENSES.md`에 있습니다. ZIP에는 Vite와 Rolldown이 삽입하는 런타임 코드의 고지도 함께 들어 있습니다.

React, React DOM, and Scheduler use the MIT license. Lucide React uses the ISC license, and its license file also includes the MIT notice for icons derived from Feather. Vite generates the versioned license inventory at `web/dist/bundled-js-licenses.md`. The ZIP also includes it as `THIRD_PARTY_LICENSES/WEB-BUNDLE-LICENSES.md`, along with `VITE-LICENSE.md` and `ROLLDOWN-LICENSE.txt` in the same directory for build-tool runtime code.

## 런타임 의존성 / Runtime dependencies

ZIP의 `node_modules/`에는 고정된 런타임 의존성과 npm 패키지가 제공하는 라이선스가 들어 있습니다. 주요 의존성은 아래와 같습니다. 설치 버전은 소스 저장소의 `package-lock.json`에 기록됩니다.

The ZIP includes the locked runtime dependencies and the notices supplied by their npm packages in `node_modules/`. The main runtime packages are listed below. The source repository's `package-lock.json` records the installed versions.

| 패키지 / Packages | 라이선스 / License |
| --- | --- |
| Express, better-sqlite3, chzzk, Twurple (API, Auth, EventSub WebSocket), trayicon | MIT |
| @googleapis/youtube | Apache License 2.0 |
| dotenv | BSD 2-Clause |

`@googleapis/youtube`는 Google LLC의 저작권 고지를 포함합니다. Apache 2.0 전문은 ZIP의 `THIRD_PARTY_LICENSES/APACHE-2.0.txt`에 별도로 포함됩니다.

`@googleapis/youtube` includes Google LLC's copyright notices. The ZIP supplies the full Apache 2.0 text at `THIRD_PARTY_LICENSES/APACHE-2.0.txt`. [Google API client license](https://github.com/googleapis/google-api-nodejs-client/blob/main/LICENSE)

## Node.js

기본 Windows ZIP에는 공식 Windows x64 Node.js 배포본의 `node.exe`가 들어 있습니다. Node.js와 동봉된 제3자 코드의 라이선스 전문은 같은 공식 배포본에서 가져와 `THIRD_PARTY_LICENSES/NODE-LICENSE.txt`에 넣습니다.

The default Windows ZIP includes `node.exe` from the official Windows x64 Node.js distribution. Its complete license file, including notices for bundled third-party code, comes from that same distribution and is included as `THIRD_PARTY_LICENSES/NODE-LICENSE.txt`. [Node.js license](https://github.com/nodejs/node/blob/main/LICENSE)

## 상표 / Trademarks

Konayuki는 독립 프로젝트입니다. Twitch Interactive, NAVER/CHZZK, Google/YouTube와 제휴 또는 공식 승인 관계가 없습니다. 서비스 이름과 로고에 관한 권리는 각 권리자에게 있습니다.

Konayuki is an independent project with no affiliation with or endorsement from Twitch Interactive, NAVER/CHZZK, or Google/YouTube. Service names and logos belong to their respective trademark owners.
