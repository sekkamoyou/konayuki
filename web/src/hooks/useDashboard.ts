import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ApiError, createApi } from "../api";
import type { Builtin, Connections, Custom, Draft, LiveStream, Notify, Settings, Status } from "../types";
import { useEventStream } from "./useEventStream";

type CommandData = { custom: Custom[]; builtin: Builtin[] };

export function useDashboard(token: string, notify: Notify, disconnect: (message?: string) => void) {
  const api = useMemo(() => createApi(token, () => disconnect("토큰이 올바르지 않음")), [token, disconnect]);
  const [connections, setConnections] = useState<Connections>();
  const [settings, setSettings] = useState<Settings>();
  const [{ custom: commands, builtin: builtins }, setCommands] = useState<CommandData>({ custom: [], builtin: [] });
  const [revision, setRevision] = useState(0);
  const [loadError, setLoadError] = useState<string>();
  const [attempt, setAttempt] = useState(0);
  const [commandBusy, setCommandBusy] = useState(false);
  const { status, setStatus, feed, offline } = useEventStream(token, revision > 0);
  const fail = useCallback(
    (error: unknown) => notify(error instanceof Error ? error.message : String(error), "error"),
    [notify],
  );

  // OAuth 인증 창에서 돌아오는 동안 저장·재연결 요청이 겹칠 수 있다.
  const connectionRequest = useRef(0);
  const refreshConnections = useCallback(async () => {
    const request = ++connectionRequest.current;
    const response = await api<Connections>("/connect");
    if (request === connectionRequest.current) setConnections(response);
  }, [api]);

  // 초기 접속과 백업 복원에만 전체를 다시 읽고 편집 중인 폼을 초기화한다.
  const load = useCallback(async () => {
    const [nextStatus, nextCommands, nextSettings] = await Promise.all([
      api<Status>("/status"),
      api<CommandData>("/commands"),
      api<Settings>("/settings"),
      refreshConnections(),
    ]);
    setStatus((current) => current ?? nextStatus);
    setCommands(nextCommands);
    setSettings(nextSettings);
    setRevision((value) => value + 1);
  }, [api, refreshConnections, setStatus]);

  useEffect(() => {
    let current = true;
    setLoadError(undefined);
    void load()
      .then(() => {
        if (current) localStorage.setItem("dashboard-token", token);
      })
      .catch((error) => {
        if (!current || (error instanceof ApiError && error.status === 401)) return;
        setLoadError(error instanceof ApiError ? error.message : "대시보드 서버에 연결할 수 없습니다.");
      });
    return () => {
      current = false;
    };
  }, [token, load, attempt]);

  useEffect(() => {
    if (!revision) return;
    const onFocus = () => void refreshConnections().catch(fail);
    window.addEventListener("focus", onFocus);
    return () => window.removeEventListener("focus", onFocus);
  }, [refreshConnections, fail, revision]);

  const mutateCommand = async (path: string, options: RequestInit, success?: string) => {
    if (commandBusy) return false;
    setCommandBusy(true);
    try {
      await api(path, options);
      setCommands(await api<CommandData>("/commands"));
      if (success) notify(success);
      return true;
    } catch (error) {
      fail(error);
      return false;
    } finally {
      setCommandBusy(false);
    }
  };

  const saveCommand = (draft: Draft, id?: number) =>
    mutateCommand(
      id ? `/commands/${id}` : "/commands",
      { method: id ? "PUT" : "POST", body: JSON.stringify(draft) },
      id ? "명령어 저장 완료" : "명령어 추가 완료",
    );

  const toggleCommand = (command: Custom) =>
    mutateCommand(`/commands/${command.id}`, {
      method: "PUT",
      body: JSON.stringify({ ...command, enabled: !command.enabled }),
    });

  const deleteCommand = (command: Custom) => {
    if (confirm(`"${command.trigger}" 명령어를 삭제하시겠습니까?`)) {
      void mutateCommand(`/commands/${command.id}`, { method: "DELETE" }, "명령어 삭제 완료");
    }
  };

  const toggleBuiltin = (builtin: Builtin) =>
    mutateCommand(`/commands/builtin/${encodeURIComponent(builtin.name)}`, {
      method: "PUT",
      body: JSON.stringify({ enabled: !builtin.enabled }),
    });

  const toggleStream = async (stream: LiveStream) => {
    try {
      await api(`/youtube/streams/${encodeURIComponent(stream.liveChatId)}`, {
        method: "PUT",
        body: JSON.stringify({ enabled: !stream.enabled }),
      });
      notify(stream.enabled ? `"${stream.title}" 대상에서 제외` : `"${stream.title}" 대상에 추가`);
    } catch (error) {
      fail(error);
    }
  };

  const saveSettings = async (next: Settings) => {
    try {
      setSettings(await api<Settings>("/settings", { method: "PUT", body: JSON.stringify(next) }));
      notify("설정 저장 완료");
      return true;
    } catch (error) {
      fail(error);
      return false;
    }
  };

  const toggleActive = async () => {
    if (!status) return;
    try {
      setStatus(await api<Status>("/bot/active", { method: "PUT", body: JSON.stringify({ active: !status.active }) }));
    } catch (error) {
      fail(error);
    }
  };

  return {
    api,
    status,
    feed,
    settings,
    commands,
    builtins,
    connections,
    load,
    refreshConnections,
    revision,
    loadError,
    retry: () => setAttempt((value) => value + 1),
    commandBusy,
    offline,
    saveCommand,
    toggleCommand,
    deleteCommand,
    toggleBuiltin,
    toggleStream,
    saveSettings,
    toggleActive,
  };
}
