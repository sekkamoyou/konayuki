import { Radio, Video } from "lucide-react";
import type { LiveStream } from "../types";
import { formatUptime } from "../format";
import { Glyph, Hint, MarqueeText, Panel, Switch } from "./shared";

function elapsed(startedAt?: string): string | undefined {
  if (!startedAt) return undefined;
  const ms = Date.now() - new Date(startedAt).getTime();
  if (Number.isNaN(ms) || ms < 0) return undefined;
  return `${formatUptime(ms)} 방송 중`;
}

export function StreamsPanel({ streams, onToggle }: { streams: LiveStream[]; onToggle: (stream: LiveStream) => void }) {
  return (
    <Panel
      icon={Radio}
      title="YouTube 스트림"
      count={streams.length}
      tail={
        <Hint label="스트림 선택 설명" align="right">
          선택한 방송마다 채팅 조회 쿼터를 사용합니다. 제외한 방송은 스위치를 켜면 다시 수신합니다.
        </Hint>
      }
    >
      <div className="stream-list">
        {streams.map((stream) => (
          <article className="stream" key={stream.liveChatId} data-off={!stream.enabled} data-polling={stream.polling}>
            <div className="stream-thumb">
              {stream.thumbnailUrl ? (
                <img src={stream.thumbnailUrl} alt="" loading="lazy" referrerPolicy="no-referrer" />
              ) : (
                <span className="placeholder">
                  <Glyph icon={Video} size={20} />
                </span>
              )}
            </div>
            <div className="stream-body">
              <MarqueeText className="stream-title" text={stream.title} />
              <div className="stream-meta">
                <span className="pill ny-badge" data-state={stream.polling ? "connected" : "disconnected"}>
                  <i className="ny-badge__dot" aria-hidden="true" />
                  {stream.polling ? "연결됨" : "대기"}
                </span>
                {elapsed(stream.startedAt) && <time>{elapsed(stream.startedAt)}</time>}
              </div>
              <div className="stream-foot">
                <Switch
                  checked={stream.enabled}
                  onChange={() => onToggle(stream)}
                  label={`${stream.title} 대상`}
                  compact
                />
                <span className="hint">{stream.enabled ? "대상" : "제외"}</span>
              </div>
            </div>
          </article>
        ))}
      </div>
    </Panel>
  );
}
