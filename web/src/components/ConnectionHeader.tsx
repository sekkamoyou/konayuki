import { ChevronDown, Eye, Radio } from "lucide-react";
import { PLATFORMS, type Platform, type Status } from "../types";
import { BrandIcon, Glyph, Hint, META, STATE_TEXT } from "./shared";

const QUOTA_LIMIT = 10_000;

/**
 * 좁은 폭에서 자리를 아끼기 위해 큰 수를 축약한다.
 * 1,000 미만은 그대로 둔다 — "842"(3자)를 "0.8k"(4자)로 바꾸면 오히려 넓어진다.
 */
function formatCount(value = 0): string {
  if (value < 1_000) return String(value);
  if (value < 10_000) return `${(value / 1_000).toFixed(1).replace(/\.0$/, "")}k`;
  if (value < 1_000_000) return `${Math.round(value / 1_000)}k`;
  return `${(value / 1_000_000).toFixed(1).replace(/\.0$/, "")}M`;
}

export function ConnectionHeader({ status, single, expanded, onToggle }: {
  status: Status;
  single?: Platform;
  expanded: boolean;
  onToggle(): void;
}) {
  const platforms = single ? [single] : PLATFORMS;
  const label = single ? `${META[single].label} 계정 설정` : "계정 설정";
  const quota = status.youtubeQuota;
  const units = quota.estimatedUnits;
  const percent = Math.min(100, (units / QUOTA_LIMIT) * 100);
  // 50% 미만에서는 굳이 알릴 필요가 없다 — 임계치를 넘을 때만 눈에 띄게 한다.
  const quotaLevel = percent >= 80 ? "danger" : percent >= 50 ? "warn" : "ok";
  const streams = status.youtubeStreams;
  const polling = streams.filter((stream) => stream.polling).length;

  return (
    <div className="statusbar">
      <button
        className="connection-toggle"
        type="button"
        aria-label={label}
        aria-controls={platforms.map((platform) => `connection-${platform}`).join(" ")}
        aria-expanded={expanded}
        onClick={onToggle}
      >
        <Glyph icon={ChevronDown} size={18} />
      </button>
      {platforms.map((platform) => {
        const info = status.platforms[platform];
        const state = info.state;
        const isYouTube = platform === "youtube";
        return (
          <div className="statusbar-item" key={platform}>
            <BrandIcon platform={platform} size={18} />
            <span className="statusbar-name ny-card-title">{META[platform].label}</span>
            <span className="pill ny-badge" data-state={state} title={STATE_TEXT[state] ?? state}>
              <i className="ny-badge__dot" aria-hidden="true" />
              <span className="pill-text">{STATE_TEXT[state] ?? state}</span>
            </span>
            {info.viewers !== undefined && (
              <span className="statusbar-count" title={`동시 시청자 ${info.viewers.toLocaleString()}명`}>
                <Glyph icon={Eye} size={12} />
                {formatCount(info.viewers)}
              </span>
            )}
            {isYouTube && streams.length > 0 && (
              <span className="tag ny-badge">
                <Glyph icon={Radio} size={12} />
                {polling}/{streams.length}
              </span>
            )}
            {/* 쿼터는 YouTube 전용이라 별도 항목이 아니라 이 항목 안에 둔다.
                평소에는 조용하고 50% 를 넘으면 배지로 드러난다. */}
            {isYouTube && quotaLevel !== "ok" && (
              <span className="pill ny-badge" data-state={quotaLevel === "danger" ? "error" : "reconnecting"}>
                <i className="ny-badge__dot" aria-hidden="true" />
                쿼터 {percent.toFixed(0)}%
              </span>
            )}
            {isYouTube && state !== "unconfigured" && (
              <Hint label="YouTube 스트림과 쿼터" align="right">
                {streams.length > 0 ? (
                  <>
                    <b>
                      스트림 {polling}/{streams.length} 연결됨
                    </b>
                    {streams.map((stream) => (
                      <span key={stream.liveChatId} className="hint-row">
                        {stream.polling ? "연결됨" : "대기"} · {stream.title}
                      </span>
                    ))}
                    <br />
                  </>
                ) : null}
                <b>
                  쿼터 {units.toLocaleString()} / {QUOTA_LIMIT.toLocaleString()} ({percent.toFixed(1)}%)
                </b>
                <span className="hint-row">
                  방송 확인 {quota.discoverCalls}회 · 시청자 {quota.viewerCalls}회 · 수신{" "}
                  {quota.listCalls}회 · 전송 {quota.insertCalls}회
                </span>
                <span className="hint-row">
                  {quota.day} 기준 · 태평양시 자정에 초기화
                </span>
                <br />
                사용량은 추정치입니다. 실제 사용량은 Google Cloud Console에서 확인하세요.
              </Hint>
            )}
            {info.lastError && (
              <Hint label={`${META[platform].label} 오류 내용`} align={platform === "twitch" ? "left" : "right"}>
                <b>마지막 오류</b>
                <br />
                {info.lastError}
              </Hint>
            )}
          </div>
        );
      })}
    </div>
  );
}
