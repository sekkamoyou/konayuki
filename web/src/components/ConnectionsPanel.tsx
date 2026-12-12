import { Fragment, useEffect, useState } from "react";
import { Copy } from "lucide-react";
import { PLATFORMS, type Api, type Connections, type Notify, type Platform, type Status } from "../types";
import { ConnectionHeader } from "./ConnectionHeader";
import { Glyph, Hint, META } from "./shared";

const SETUP_GUIDES: Record<Platform, React.ReactNode> = {
  twitch: (
    <>
      1.{" "}
      <a className="ny-link" href="https://dev.twitch.tv/console" target="_blank" rel="noopener noreferrer">
        Twitch Developer Console
      </a>
      에서 앱을 등록하고 Client ID와 Client Secret을 발급받습니다.
      <br />
      2. 아래 URI를 OAuth Redirect URLs에 등록합니다. 포트를 변경하면 다시 등록해야 합니다.
      <br />
      3. 앱 정보와 방송 채널 로그인명을 저장한 뒤 봇 계정으로 연결합니다.
      <br />
      다른 채널에서 연결에 실패하면 봇 계정의 모더레이터 권한을 확인하세요.
    </>
  ),
  chzzk: (
    <>
      1. 채널 URL 끝의 32자리 ID를 입력합니다. 쿠키 없이 연결하면 채팅만 수신합니다.
      <br />
      2. 응답을 보내려면 봇 계정으로 네이버에 로그인하고 개발자 도구의 Application → Cookies → naver.com에서
      NID_AUT와 NID_SES를 복사합니다.
      <br />
      3. 두 값을 함께 붙여넣거나 개별 입력한 뒤 저장하고 재연결합니다.
    </>
  ),
  youtube: (
    <>
      1.{" "}
      <a className="ny-link" href="https://console.cloud.google.com/" target="_blank" rel="noopener noreferrer">
        Google Cloud Console
      </a>
      에서 YouTube Data API v3를 활성화합니다.
      <br />
      2. Google Auth Platform에서 동의 화면을 설정하고 <b>데스크톱 앱</b> OAuth 클라이언트를 만듭니다.
      외부 앱이 테스트 상태이면 갱신 토큰이 7일 후 만료됩니다.
      <br />
      3. 기본 Redirect URI는 <code>http://127.0.0.1:3119/oauth/youtube</code>입니다. 기존 웹 클라이언트는
      같은 URI를 Google에 등록해야 합니다.
      <br />
      4. Client ID와 Client Secret을 저장한 뒤 연결을 눌러 권한을 승인합니다.
    </>
  ),
};

export function ConnectionsPanel({
  connections,
  status,
  api,
  refresh,
  notify,
}: {
  connections: Connections;
  status: Status;
  api: Api;
  refresh(): Promise<void>;
  notify: Notify;
}) {
  const [media] = useState(() => window.matchMedia("(max-width: 720px)"));
  const [compact, setCompact] = useState(media.matches);
  const [expanded, setExpanded] = useState(false);
  const [openPlatform, setOpenPlatform] = useState<Platform>();
  useEffect(() => {
    const sync = () => setCompact(media.matches);
    media.addEventListener("change", sync);
    return () => media.removeEventListener("change", sync);
  }, [media]);

  const [drafts, setDrafts] = useState<Record<Platform, Record<string, string>>>({
    twitch: {},
    chzzk: {},
    youtube: {},
  });
  const [pending, setPending] = useState<Partial<Record<Platform, boolean>>>({});
  const update = (platform: Platform, key: string, value: string) =>
    setDrafts((current) => ({ ...current, [platform]: { ...current[platform], [key]: value } }));
  const run = async (platform: Platform, action: () => Promise<void>) => {
    if (pending[platform]) return;
    setPending((current) => ({ ...current, [platform]: true }));
    try {
      await action();
    } catch (error) {
      notify(error instanceof Error ? error.message : String(error), "error");
    } finally {
      setPending((current) => ({ ...current, [platform]: false }));
    }
  };
  const save = (platform: Platform) =>
    run(platform, async () => {
      await api(`/connect/${platform}`, { method: "PUT", body: JSON.stringify(drafts[platform]) });
      setDrafts((current) => ({ ...current, [platform]: {} }));
      await refresh();
      notify("계정 정보 저장 완료");
    });
  const authorize = (platform: "twitch" | "youtube") =>
    run(platform, async () => {
      const data = (await api(`/connect/${platform}/authorize`, { method: "POST" })) as { url: string };
      window.open(data.url, "_blank", "noopener,noreferrer");
    });
  const reconnect = (platform: Platform) =>
    run(platform, async () => {
      const result = (await api(`/connect/${platform}/reconnect`, { method: "POST" })) as {
        ok: boolean;
        error?: string;
      };
      if (!result.ok) throw new Error(result.error ?? "재연결 실패");
      await refresh();
    });
  const disconnect = (platform: Platform) =>
    run(platform, async () => {
      await api(`/connect/${platform}`, { method: "DELETE" });
      setDrafts((current) => ({ ...current, [platform]: {} }));
      await refresh();
    });
  const copy = async (value: string) => {
    try {
      await navigator.clipboard.writeText(value);
      notify("Redirect URI 복사 완료");
    } catch {
      notify("복사 실패 · URI를 직접 복사하세요.", "error");
    }
  };
  return (
    <section className="panel panel-wide connections" aria-label="플랫폼 현황 및 계정 설정">
      {!compact && (
        <ConnectionHeader status={status} expanded={expanded} onToggle={() => setExpanded(!expanded)} />
      )}
      <div className="connection-grid">
        {PLATFORMS.map((platform) => {
          const fields = connections[platform].fields ?? {};
          const open = compact ? openPlatform === platform : expanded;
          return (
            <Fragment key={platform}>
              {compact && (
                <ConnectionHeader
                  status={status}
                  single={platform}
                  expanded={open}
                  onToggle={() => setOpenPlatform(open ? undefined : platform)}
                />
              )}
              <fieldset
                id={`connection-${platform}`}
                className="connection-card"
                hidden={!open}
                disabled={pending[platform]}
                aria-label={`${META[platform].label} 설정`}
              >
                {platform !== "chzzk" && (
                  <>
                    <label className="field ny-field">
                      <span>Client ID</span>
                      <input
                        className="ny-input"
                        value={drafts[platform].clientId ?? fields.clientId ?? ""}
                        onChange={(event) => update(platform, "clientId", event.target.value)}
                      />
                    </label>
                    <label className="field ny-field">
                      <span>Client Secret{fields.clientSecret?.set && " · 설정됨"}</span>
                      <input
                        className="ny-input"
                        type="password"
                        autoComplete="off"
                        value={drafts[platform].clientSecret ?? ""}
                        onChange={(event) => update(platform, "clientSecret", event.target.value)}
                      />
                    </label>
                  </>
                )}
                {platform === "twitch" && (
                  <label className="field ny-field">
                    <span>방송 채널 로그인명</span>
                    <input
                      className="ny-input"
                      value={drafts.twitch.broadcasters ?? fields.broadcasters?.map((entry) => entry.login).join(", ") ?? ""}
                      onChange={(event) => update("twitch", "broadcasters", event.target.value)}
                    />
                  </label>
                )}
                {platform === "chzzk" && (
                  <>
                    {status.platforms.chzzk.state === "readonly" && (
                      <p className="connection-note">
                        응답을 보내려면 봇 계정 쿠키를 저장한 뒤 재연결하세요.
                      </p>
                    )}
                    <label className="field ny-field">
                      <span>채널 ID</span>
                      <input
                        className="ny-input"
                        value={drafts.chzzk.channelId ?? fields.channelId ?? ""}
                        onChange={(event) => update("chzzk", "channelId", event.target.value)}
                      />
                    </label>
                    <label className="field ny-field">
                      <span>로그인 쿠키</span>
                      <textarea
                        className="ny-textarea ny-textarea--mono"
                        placeholder="NID_AUT=...; NID_SES=..."
                        autoComplete="off"
                        spellCheck={false}
                        value={drafts.chzzk.cookieBlob ?? ""}
                        onChange={(event) => update("chzzk", "cookieBlob", event.target.value)}
                      />
                    </label>
                    <details>
                      <summary>개별 쿠키 입력</summary>
                      <label className="field ny-field">
                        <span>NID_AUT{fields.nidAuth?.set && " · 설정됨"}</span>
                        <input
                          className="ny-input"
                          type="password"
                          autoComplete="off"
                          value={drafts.chzzk.nidAuth ?? ""}
                          onChange={(event) => update("chzzk", "nidAuth", event.target.value)}
                        />
                      </label>
                      <label className="field ny-field">
                        <span>NID_SES{fields.nidSession?.set && " · 설정됨"}</span>
                        <input
                          className="ny-input"
                          type="password"
                          autoComplete="off"
                          value={drafts.chzzk.nidSession ?? ""}
                          onChange={(event) => update("chzzk", "nidSession", event.target.value)}
                        />
                      </label>
                    </details>
                    <p className="connection-note">
                      <strong>계정 보호조치 위험이 있습니다.</strong> 비공식 API에 네이버 로그인 쿠키를 사용합니다.
                      방송 본계정과 분리된 봇 계정을 사용하세요. 쿠키는 <code>data/konayuki.db</code>에 평문으로 저장됩니다.
                    </p>
                  </>
                )}
                {platform === "chzzk" && fields.nickname && <Hint label="확인된 봇 계정">{fields.nickname}</Hint>}
                {platform === "youtube" && (
                  <>
                    <label className="field ny-field">
                      <span>Redirect URI</span>
                      <input
                        className="ny-input"
                        value={drafts.youtube.redirectUri ?? fields.redirectUri ?? ""}
                        onChange={(event) => update("youtube", "redirectUri", event.target.value)}
                      />
                    </label>
                    <ul className="connection-note">
                      <li>YouTube Data API로 방송과 채팅을 조회하고 명령어 응답과 예약 메시지를 전송합니다.</li>
                      <li>
                        채팅은 화면에 일시적으로 표시됩니다. <code>DEBUG</code>를 켜면 작성자와 내용이 로컬 로그에 남을 수 있습니다.
                      </li>
                      <li>
                        Client Secret은 <code>data/konayuki.db</code>에, OAuth 토큰은 <code>.tokens/youtube.json</code>에 평문으로 저장됩니다.
                      </li>
                      <li>
                        연결을 해제하면 대시보드에 저장한 자격증명과 토큰이 삭제됩니다. 앱 권한은{" "}
                        <a
                          className="ny-link"
                          href="https://security.google.com/settings/security/permissions"
                          target="_blank"
                          rel="noopener noreferrer"
                        >
                          Google 계정 설정
                        </a>
                        에서 철회할 수 있습니다.
                      </li>
                    </ul>
                    <p className="connection-note">
                      YouTube 연결에는{" "}
                      <a
                        className="ny-link"
                        href="https://www.youtube.com/t/terms"
                        target="_blank"
                        rel="noopener noreferrer"
                      >
                        YouTube 서비스 약관
                      </a>
                      과{" "}
                      <a
                        className="ny-link"
                        href="https://policies.google.com/privacy"
                        target="_blank"
                        rel="noopener noreferrer"
                      >
                        Google 개인정보처리방침
                      </a>
                      이 적용됩니다.
                    </p>
                  </>
                )}
                <details className="setup-guide">
                  <summary>설정 방법</summary>
                  {SETUP_GUIDES[platform]}
                  {fields.redirectUri && (
                    <div className="redirect-uri">
                      <code>{fields.redirectUri}</code>
                      <button
                        className="btn btn-sm ny-button ny-button--sm ny-button--secondary"
                        type="button"
                        onClick={() => void copy(fields.redirectUri!)}
                      >
                        <Glyph icon={Copy} size={14} />
                        복사
                      </button>
                    </div>
                  )}
                </details>
                <div className="connection-actions">
                  <button
                    className="btn btn-sm ny-button ny-button--sm"
                    type="button"
                    onClick={() => void save(platform)}
                  >
                    저장
                  </button>
                  {platform !== "chzzk" && (
                    <button
                      className="btn btn-sm ny-button ny-button--sm"
                      type="button"
                      onClick={() => void authorize(platform)}
                    >
                      연결
                    </button>
                  )}
                  <button
                    className="btn btn-sm ny-button ny-button--sm ny-button--secondary"
                    type="button"
                    onClick={() => void reconnect(platform)}
                  >
                    재연결
                  </button>
                  <button
                    className="btn btn-sm ny-button ny-button--sm ny-button--danger"
                    type="button"
                    onClick={() => void disconnect(platform)}
                  >
                    연결 해제
                  </button>
                </div>
              </fieldset>
            </Fragment>
          );
        })}
      </div>
    </section>
  );
}
