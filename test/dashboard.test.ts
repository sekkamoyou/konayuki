import assert from "node:assert/strict";
import test from "node:test";
import { createApi } from "../web/src/api.js";
import { commandDraft, showStreamSelection } from "../web/src/dashboard.js";
import type { CommandForm, Custom, LiveStream } from "../web/src/types.js";

test("대시보드에서 제외하거나 일시 중지된 YouTube 방송이 하나 남아도 선택 패널을 유지한다", () => {
  const stream: LiveStream = { liveChatId: "a", broadcastId: "1", title: "A", enabled: true, polling: true };
  const excluded = { ...stream, liveChatId: "b", enabled: false, polling: false };
  assert.equal(showStreamSelection([stream, excluded]), true);
  assert.equal(showStreamSelection([excluded]), true);
  assert.equal(showStreamSelection([{ ...stream, polling: false }]), true);
  assert.equal(showStreamSelection([stream]), false);
  assert.equal(showStreamSelection([]), false);
});

test("명령어 저장 시 편집 중 변경한 활성 상태를 유지하며 삭제된 항목을 재생성하지 않는다", () => {
  const form: CommandForm = { trigger: "날씨", aliases: "weather, 하늘", response: "맑음", privilegedOnly: false, cooldownSec: 0, platforms: [] };
  const current: Custom = { ...form, id: 7, enabled: false, aliases: [], response: "흐림" };
  assert.deepEqual(commandDraft(form, 7, [current]), { ...form, enabled: false, aliases: ["weather", "하늘"] });
  assert.equal(commandDraft(form, 7, [{ ...current, enabled: true }])?.enabled, true);
  assert.equal(commandDraft(form, 7, []), undefined);
  assert.equal(commandDraft(form, undefined, [])?.enabled, true);
});

test("대시보드 API는 명령어 충돌을 메시지로 표시하고 401에서만 로그아웃한다", async (t) => {
  let unauthorized = false;
  const api = createApi("test", () => { unauthorized = true; });
  const conflict = "이미 사용 중인 이름입니다.";
  const responses = [
    Response.json({ error: conflict }, { status: 409 }),
    new Response(null, { status: 204 }),
    Response.json({ error: "unauthorized" }, { status: 401 }),
  ];
  t.mock.method(globalThis, "fetch", async (url: string, options: RequestInit) => {
    assert.equal(url, "/api/commands");
    assert.equal(new Headers(options.headers).get("authorization"), "Bearer test");
    return responses.shift()!;
  });
  await assert.rejects(api("/commands"), { status: 409, message: conflict });
  assert.equal(unauthorized, false);
  assert.equal(await api("/commands"), undefined);
  await assert.rejects(api("/commands"), { status: 401 });
  assert.equal(unauthorized, true);
});

test("계정 설정 헤더는 데스크톱에서 세 플랫폼을, 모바일에서 해당 플랫폼만 제어한다", async () => {
  const { createElement } = await import("react");
  const { renderToStaticMarkup } = await import("react-dom/server");
  const { tsImport } = await import("tsx/esm/api");
  const { ConnectionHeader } = await tsImport("../web/src/components/ConnectionHeader.tsx", {
    parentURL: import.meta.url, tsconfig: "web/tsconfig.json",
  });
  const { StateStore } = await import("../src/core/state.js");
  const state = new StateStore();
  try {
    state.setPlatform("youtube", "error", "모의 오류");
    state.setViewers("twitch", 124);
    const status = { ...state.snapshot(), active: true };
    const render = (single?: string) => renderToStaticMarkup(createElement(ConnectionHeader, {
      status, single, expanded: Boolean(single), onToggle() {},
    }));
    const desktop = render();
    assert.match(desktop, /aria-controls="connection-twitch connection-chzzk connection-youtube"/);
    assert.match(desktop, /aria-expanded="false"/);
    assert.match(desktop, /동시 시청자 124명/);
    assert.match(desktop, /<\/button>.*YouTube 스트림과 쿼터.*YouTube 오류 내용/);
    const mobile = render("chzzk");
    assert.match(mobile, /aria-controls="connection-chzzk"/);
    assert.match(mobile, /aria-expanded="true"/);
    assert.doesNotMatch(mobile, /Twitch|YouTube/);
  } finally { state.dispose(); }
});
