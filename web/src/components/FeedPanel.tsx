import { useEffect, useRef, useState } from "react";
import { Clock, Crown, EyeOff, MessageSquare } from "lucide-react";
import { PLATFORMS, type FeedItem, type Platform } from "../types";
import { BrandIcon, Empty, Glyph, META, Panel } from "./shared";

const clock = (at: number) =>
  new Date(at).toLocaleTimeString("ko-KR", { hour: "2-digit", minute: "2-digit", hour12: false });

export function FeedPanel({ feed }: { feed: FeedItem[] }) {
  const [hidden, setHidden] = useState<Platform[]>([]);
  const [showTime, setShowTime] = useState(() => localStorage.getItem("feed-timestamp") === "on");
  const boxRef = useRef<HTMLDivElement>(null);
  // 사용자가 위로 올려 읽는 중이면 자동 스크롤로 끌어내리지 않는다.
  const pinned = useRef(true);

  useEffect(() => {
    localStorage.setItem("feed-timestamp", showTime ? "on" : "off");
  }, [showTime]);

  const visible = feed.filter((item) => !hidden.includes(item.platform));

  useEffect(() => {
    const box = boxRef.current;
    if (box && pinned.current) box.scrollTop = box.scrollHeight;
  }, [visible.length, visible.at(-1)?.key, showTime]);

  const toggleFilter = (platform: Platform) =>
    setHidden((list) => (list.includes(platform) ? list.filter((value) => value !== platform) : [...list, platform]));

  return (
    <Panel
      icon={MessageSquare}
      title="라이브 채팅"
      tail={
        <span className="feed-count">최근 {feed.length}개</span>
      }
    >
      <div className="feed-toolbar">
        <div className="chips">
          {PLATFORMS.map((platform) => {
            const on = !hidden.includes(platform);
            const count = feed.filter((item) => item.platform === platform).length;
            return (
              <button
                type="button"
                className="chip ny-chip"
                key={platform}
                aria-pressed={on}
                title={`${META[platform].label} ${on ? "숨기기" : "보기"}`}
                onClick={() => toggleFilter(platform)}
              >
                <BrandIcon platform={platform} size={17} />
                {META[platform].label}
                {count > 0 && <span className="ny-chip__count">{count}</span>}
              </button>
            );
          })}
        </div>
        <label className="switch feed-time-toggle">
          <input className="ny-switch" type="checkbox" checked={showTime} onChange={(event) => setShowTime(event.target.checked)} />
          <span className="switch-text">
            <b>
              <Glyph icon={Clock} size={13} /> 시간 표시
            </b>
          </span>
        </label>
      </div>

      {visible.length === 0 && feed.length > 0 ? (
        // 메시지가 있는데 안 보이는 상황은 원인을 알려줘야 고장으로 오해하지 않는다.
        <Empty icon={EyeOff} title="선택한 플랫폼에 채팅 없음" />
      ) : visible.length === 0 ? (
        <div className="feed feed-idle">
          <Empty icon={MessageSquare} title="채팅 없음" />
        </div>
      ) : (
        <div
          className="feed"
          ref={boxRef}
          onScroll={(event) => {
            const box = event.currentTarget;
            pinned.current = box.scrollHeight - box.scrollTop - box.clientHeight < 40;
          }}
        >
          {visible.map((item) => (
            <div className="msg" key={item.key}>
              {showTime && <time dateTime={new Date(item.at).toISOString()}>{clock(item.at)}</time>}
              <BrandIcon platform={item.platform} size={14} />
              <span className="author" title={item.author}>
                {item.author}
              </span>
              {item.privileged && <Glyph icon={Crown} size={12} className="msg-priv" />}
              <span className="text">{item.text}</span>
            </div>
          ))}
        </div>
      )}
    </Panel>
  );
}
