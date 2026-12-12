import { useCallback, useState } from "react";
import { Clock, LogOut, Moon, Play, Snowflake, Sun } from "lucide-react";
import { BuiltinPanel } from "./components/BuiltinPanel";
import { CommandsPanel } from "./components/CommandsPanel";
import { ConnectionsPanel } from "./components/ConnectionsPanel";
import { FeedPanel } from "./components/FeedPanel";
import { Gate } from "./components/Gate";
import { SettingsPanel } from "./components/SettingsPanel";
import { StreamsPanel } from "./components/StreamsPanel";
import { Toasts, useToasts } from "./components/Toasts";
import { Glyph } from "./components/shared";
import { ToolsPanel } from "./ToolsPanel";
import { showStreamSelection } from "./dashboard";
import { formatUptime } from "./format";
import { useDashboard } from "./hooks/useDashboard";
import { useTheme } from "./hooks/useTheme";

export function App() {
  const { theme, toggle } = useTheme();
  const [token, setToken] = useState(() => localStorage.getItem("dashboard-token") ?? "");
  const [gateError, setGateError] = useState<string>();
  const disconnect = useCallback((error?: string) => {
    localStorage.removeItem("dashboard-token");
    setGateError(error);
    setToken("");
  }, []);

  if (!token) {
    return <Gate onSubmit={setToken} error={gateError} theme={theme} toggleTheme={toggle} />;
  }
  return <Dashboard token={token} theme={theme} toggle={toggle} disconnect={disconnect} />;
}

function Dashboard({
  token,
  theme,
  toggle,
  disconnect,
}: {
  token: string;
  theme: string;
  toggle: () => void;
  disconnect: (error?: string) => void;
}) {
  const { toasts, push } = useToasts();
  const {
    api,
    status,
    feed,
    settings,
    commands,
    builtins,
    connections,
    load,
    refreshConnections,
    saveCommand,
    toggleCommand,
    deleteCommand,
    toggleBuiltin,
    toggleStream,
    saveSettings,
    toggleActive,
    revision,
    loadError,
    retry,
    commandBusy,
    offline,
  } = useDashboard(token, push, disconnect);
  if (loadError) {
    return (
      <main className="gate">
        <div className="gate-card">
          <p className="banner error" role="alert">{loadError}</p>
          <button className="btn ny-button" onClick={retry}>다시 시도</button>
          <button className="btn ny-button ny-button--secondary" onClick={() => disconnect()}>토큰 변경</button>
        </div>
      </main>
    );
  }
  if (!settings || !status || !connections)
    return (
      <main className="gate" role="status">
        불러오는 중…
      </main>
    );
  return (
    <>
      <header className="topbar">
        <div className="topbar-inner">
          <div className="brand">
            <span className="brand-mark">
              <Glyph icon={Snowflake} size={20} />
            </span>
            <h1 className="ny-feed-title">konayuki</h1>
          </div>
          <div className="topbar-actions">
            <span className="uptime">
              <Glyph icon={Clock} size={13} />
              <span className="uptime-label">업타임</span> {formatUptime(status.uptimeMs)}
            </span>
            <button
              type="button"
              className="btn btn-sm ny-button ny-button--sm ny-button--secondary"
              onClick={() => void toggleActive()}
            >
              <Glyph icon={Play} size={14} />
              {status.active === false ? "봇 활성" : "봇 대기"}
            </button>
            <span className="pill ny-badge" data-state={status.active === false ? "disconnected" : "connected"}>
              {status.active === false ? "대기" : "활성"}
            </span>
            <button
              type="button"
              className="btn-icon ny-button ny-button--icon"
              onClick={toggle}
              aria-label={theme === "dark" ? "라이트 모드로 전환" : "다크 모드로 전환"}
              title={theme === "dark" ? "라이트 모드" : "다크 모드"}
            >
              <Glyph icon={theme === "dark" ? Sun : Moon} size={17} />
            </button>
            <button
              type="button"
              className="btn-icon ny-button ny-button--icon"
              onClick={() => disconnect()}
              aria-label="연결 해제"
              title="연결 해제"
            >
              <Glyph icon={LogOut} size={17} />
            </button>
          </div>
        </div>
      </header>

      <main className="shell">
        {offline && (
          <div className="banner error panel-wide" role="alert">
            서버 연결 끊김 · 재연결 중…
          </div>
        )}
        <ConnectionsPanel
          connections={connections}
          status={status}
          api={api}
          refresh={refreshConnections}
          notify={push}
        />
        {/* 넓은 화면에서 2열이 되도록 열을 명시적으로 묶는다.
            좁은 화면에서는 두 묶음이 위아래로 쌓여 DOM 순서대로 보인다. */}
        <div className="col col-narrow">
          {showStreamSelection(status.youtubeStreams) && (
            <StreamsPanel streams={status.youtubeStreams} onToggle={toggleStream} />
          )}
          <FeedPanel feed={feed} />
          <SettingsPanel key={revision} saved={settings} onSave={saveSettings} />
          <ToolsPanel api={api} refresh={load} notify={push} status={status} settings={settings} />
        </div>
        <div className="col col-wide">
          <CommandsPanel
            key={revision}
            busy={commandBusy}
            commands={commands}
            prefix={settings.prefix}
            onSave={saveCommand}
            onToggle={toggleCommand}
            onDelete={deleteCommand}
          />
          <BuiltinPanel busy={commandBusy} builtins={builtins} prefix={settings.prefix} onToggle={toggleBuiltin} />
        </div>
      </main>

      <Toasts toasts={toasts} />
    </>
  );
}
