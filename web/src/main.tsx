import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import {
  Check,
  ChevronDown,
  CircleAlert,
  CircleCheck,
  Clock,
  Copy,
  Crown,
  Eye,
  EyeOff,
  Globe,
  Info,
  LogOut,
  MessageSquare,
  Moon,
  Pencil,
  Play,
  Plus,
  Puzzle,
  Radio,
  Settings as SettingsIcon,
  Snowflake,
  Sparkles,
  Sun,
  Timer,
  Trash2,
  Video,
  VideoOff,
  X,
  Zap,
  type LucideIcon,
} from "lucide-react";
import { siTwitch, siYoutube } from "simple-icons";
import "pretendard-jp/dist/web/variable/pretendardvariable-jp-dynamic-subset.css";
import "./neyuki/tokens.css";
import "./neyuki/type.css";
import "./neyuki/primitives.css";
import "./style.css";

/* ── 타입 ───────────────────────────────────────── */
type Platform = "twitch" | "chzzk" | "youtube";
type Custom = {
  id: number;
  trigger: string;
  aliases: string[];
  response: string;
  enabled: boolean;
  privilegedOnly: boolean;
  cooldownSec: number;
  platforms: Platform[];
};
type Draft = Omit<Custom, "id">;
type CommandForm = Omit<Draft, "aliases"> & { aliases: string };
type Builtin = { name: string; aliases: string[]; description: string; enabled: boolean };
type Settings = {
  prefix: string;
  platformEnabled: Record<Platform, boolean>;
  youtubePollingEnabled: boolean;
  viewerCountEnabled: boolean;
};
type LiveStream = {
  liveChatId: string;
  broadcastId: string;
  title: string;
  thumbnailUrl?: string;
  startedAt?: string;
  enabled: boolean;
  polling: boolean;
};
type Status = {
  active: boolean;
  uptimeMs: number;
  platforms: Record<Platform, { state: string; receivedMessages: number; viewers?: number; lastError?: string }>;
  youtubeQuota: {
    discoverCalls: number;
    viewerCalls: number;
    listCalls: number;
    insertCalls: number;
    estimatedUnits: number;
    day: string;
  };
  youtubeStreams: LiveStream[];
};
type FeedItem = { key: number; platform: Platform; author: string; text: string; privileged: boolean; at: number };

type Connection = {
  configured?: boolean;
  tokenPresent?: boolean;
  fields?: { clientId?: string; clientSecret?: { set: boolean }; channelId?: string; nidAuth?: { set: boolean }; nidSession?: { set: boolean }; nickname?: string; redirectUri?: string; botLogin?: string; broadcasters?: Array<{ id: string; login: string }> };
  status?: { state?: string };
};
type Connections = Record<Platform, Connection>;
type Toast = { id: number; text: string; kind: "ok" | "error" };

const PLATFORMS: Platform[] = ["twitch", "chzzk", "youtube"];

const SETUP_GUIDES: Record<Platform, React.ReactNode> = {
  twitch: <>1. <a className="ny-link" href="https://dev.twitch.tv/console" target="_blank" rel="noopener noreferrer">Twitch Developer Console</a>에서 앱을 등록해 Client ID/Secret을 발급한다.<br/>2. OAuth Redirect URLs에 아래 URI를 정확히 등록한다.<br/>3. Client ID/Secret 저장 후 방송 채널 로그인명을 입력하고 연결한다. 숫자 ID는 자동 조회된다.<br/>아래 값을 그대로 복사해 넣으세요. 호스트와 포트가 플랫폼마다 다르므로 서로 바꿔 쓰면 연결되지 않습니다.<br/>채널에서 실패하면 봇 계정을 모더레이터로 지정한다.</>,
  chzzk: <>1. 채널 URL 끝의 32자리 ID를 입력합니다.<br/>2. 봇 계정으로 네이버에 로그인한 뒤 개발자 도구의 Application → Cookies → naver.com에서 NID_AUT와 NID_SES를 복사합니다.<br/>3. 두 값을 쿠키 블롭에 붙여넣거나 개별 입력란에 입력한 뒤 저장하고 재연결합니다.</>,
  youtube: <>
    1. <a className="ny-link" href="https://console.cloud.google.com/" target="_blank" rel="noopener noreferrer">Google Cloud Console</a>에서 본인의 프로젝트를 만들고 YouTube Data API v3를 활성화합니다.<br/>
    2. Google Auth Platform에서 OAuth 동의 화면을 설정하고, <b>데스크톱 앱</b> 유형의 OAuth 클라이언트를 만듭니다. 외부 앱은 갱신 토큰의 7일 만료를 피하려면 프로덕션으로 게시합니다.<br/>
    3. 데스크톱 앱은 기본 루프백 주소 <code>http://127.0.0.1:3119/oauth/youtube</code>를 사용합니다. 웹 애플리케이션 클라이언트를 이미 사용 중이면 대시보드의 Redirect URI를 해당 클라이언트에 정확히 등록합니다.<br/>
    4. Client ID와 Client Secret을 저장한 뒤 연결을 눌러 Google에서 권한을 승인합니다.
  </>,
};

// 브랜드 마크·색상은 simple-icons(CC0)에서 가져온다.
// CHZZK 는 simple-icons 에 없어서(2026-07 확인) 직접 그린 마크를 쓴다.
// scale: simple-icons 경로는 24x24 를 꽉 채우므로 축소해 배경 여백을 만든다.
//        직접 그린 CHZZK 마크는 이미 여백을 포함하므로 그대로 둔다.
const META: Record<Platform, { label: string; brand: string; path: string; scale: number }> = {
  twitch: { label: "Twitch", brand: `#${siTwitch.hex}`, path: siTwitch.path, scale: 0.62 },
  chzzk: { label: "CHZZK", brand: "#00d68f", path: "M13.9 4.9 7.3 13.6h3.6l-1 5.5 6.8-8.9h-3.7l.9-5.3Z", scale: 1 },
  youtube: { label: "YouTube", brand: `#${siYoutube.hex}`, path: siYoutube.path, scale: 0.62 },
};

/** 플랫폼 식별용 사각 브랜드 아이콘. 브랜드 색 배경 + 흰색 마크. */
function BrandIcon({ platform, size = 16 }: { platform: Platform; size?: number }) {
  const { brand, path, scale } = META[platform];
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" className="brand-ico" aria-hidden="true">
      <rect width="24" height="24" rx="6" fill={brand} />
      <g transform={`translate(12 12) scale(${scale}) translate(-12 -12)`}>
        <path fill="#fff" d={path} />
      </g>
    </svg>
  );
}
const STATE_TEXT: Record<string, string> = {
  connected: "연결됨",
  disconnected: "끊김",
  reconnecting: "재연결 중",
  unconfigured: "미설정",
  error: "오류",
  loading: "확인 중",
};
const QUOTA_LIMIT = 10_000;
const EMPTY_DRAFT: CommandForm = {
  trigger: "",
  aliases: "",
  response: "",
  enabled: true,
  privilegedOnly: false,
  cooldownSec: 0,
  platforms: [],
};

/* ── 아이콘 ─────────────────────────────────────────
   UI 아이콘은 lucide-react(ISC), 브랜드 마크는 simple-icons(CC0)를 쓴다.
   이모지는 OS 별로 모양·톤이 달라져 쓰지 않는다. */
const ICON_STROKE = 1.75;

/** 패널 머리말·빈 상태 등에서 쓰는 아이콘 렌더 헬퍼. */
function Glyph({ icon: Icon, size = 16, className }: { icon: LucideIcon; size?: number; className?: string }) {
  return <Icon size={size} strokeWidth={ICON_STROKE} className={className} aria-hidden="true" />;
}

/* ── 유틸 ───────────────────────────────────────── */
function formatUptime(ms = 0): string {
  const total = Math.floor(ms / 1000);
  const days = Math.floor(total / 86_400);
  const hours = Math.floor((total % 86_400) / 3_600);
  const minutes = Math.floor((total % 3_600) / 60);
  if (days) return `${days}일 ${hours}시간`;
  if (hours) return `${hours}시간 ${minutes}분`;
  if (minutes) return `${minutes}분`;
  return `${total}초`;
}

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

class ApiError extends Error {
  constructor(message: string, readonly status: number) {
    super(message);
  }
}

/* ── 훅 ─────────────────────────────────────────── */
function useTheme() {
  const [theme, setTheme] = useState<"light" | "dark">(() => {
    const stored = localStorage.getItem("dashboard-theme");
    if (stored === "light" || stored === "dark") return stored;
    return window.matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light";
  });
  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    localStorage.setItem("dashboard-theme", theme);
    document
      .querySelector('meta[name="theme-color"]')
      ?.setAttribute("content", theme === "dark" ? "#0b1015" : "#f4f7fa");
  }, [theme]);
  return { theme, toggle: () => setTheme((value) => (value === "dark" ? "light" : "dark")) };
}

function useToasts() {
  const [toasts, setToasts] = useState<Toast[]>([]);
  const seq = useRef(0);
  const push = (text: string, kind: "ok" | "error" = "ok") => {
    const id = (seq.current += 1);
    setToasts((list) => [...list, { id, text, kind }]);
    setTimeout(() => setToasts((list) => list.filter((item) => item.id !== id)), 2800);
  };
  return { toasts, push };
}

/* ── 공용 컴포넌트 ──────────────────────────────── */
function Switch({
  checked,
  onChange,
  label,
  note,
  compact,
  icon,
}: {
  checked: boolean;
  onChange: (next: boolean) => void;
  /** 화면에 보이는 문구이자 compact 모드의 aria-label — 문자열만 받는다. */
  label: string;
  note?: string;
  compact?: boolean;
  icon?: React.ReactNode;
}) {
  // compact 모드는 트랙만 노출하고 라벨은 스크린리더용 aria-label 로 전달한다.
  return (
    <label className="switch" title={compact ? label : undefined}>
      <input
        className="ny-switch"
        type="checkbox"
        checked={checked}
        aria-label={compact ? label : undefined}
        onChange={(event) => onChange(event.target.checked)}
      />
      {!compact && (
        <>
          {icon}
          <span className="switch-text">
            <b>{label}</b>
            {note && <small>{note}</small>}
          </span>
        </>
      )}
    </label>
  );
}

/**
 * 넘치는 텍스트를 음악 위젯처럼 좌우로 자동 스크롤해 전체를 보여준다.
 * 넘치지 않으면 애니메이션을 걸지 않는다(불필요한 움직임 방지).
 */
function MarqueeText({ text, className }: { text: string; className?: string }) {
  const boxRef = useRef<HTMLParagraphElement>(null);
  const innerRef = useRef<HTMLSpanElement>(null);
  const [distance, setDistance] = useState(0);

  useLayoutEffect(() => {
    const box = boxRef.current;
    const inner = innerRef.current;
    if (!box || !inner) return;
    const measure = () => {
      const over = inner.scrollWidth - box.clientWidth;
      setDistance(over > 4 ? over : 0);
    };
    measure();
    // 열 너비가 바뀌거나 화면을 돌리면 넘침 여부가 달라진다.
    const observer = new ResizeObserver(measure);
    observer.observe(box);
    return () => observer.disconnect();
  }, [text]);

  return (
    <p className={className} ref={boxRef} title={text}>
      <span
        className="stream-title-inner"
        ref={innerRef}
        data-marquee={distance > 0}
        style={
          distance > 0
            ? ({
                ["--marquee-distance"]: `${distance}px`,
                // 이동 거리에 비례해 속도를 일정하게 유지한다(약 30px/s).
                ["--marquee-duration"]: `${Math.max(6, distance / 30 + 4).toFixed(1)}s`,
              } as React.CSSProperties)
            : undefined
        }
      >
        {text}
      </span>
    </p>
  );
}

/**
 * 상시 노출하면 화면을 잡아먹는 보조 설명을 ⓘ 버튼 뒤로 숨긴다.
 * 클릭으로 열고 바깥 클릭·Esc 로 닫는다(터치 환경 고려 — hover 전용으로 두지 않는다).
 */
// align: 팝업이 펼쳐질 방향. 트리거가 화면 오른쪽 끝에 붙는 경우에만 "right" 를 준다.
function Hint({ label, align = "left", children }: { label: string; align?: "left" | "right"; children: React.ReactNode }) {
  const [open, setOpen] = useState(false);
  // 아래 공간이 부족하면 위로 펼친다. 그대로 두면 뷰포트 하단에서 팝업이 잘리고
  // 문서가 늘어나 한눈에 안 들어온다.
  const [direction, setDirection] = useState<"down" | "up">("down");
  const wrapRef = useRef<HTMLSpanElement>(null);
  const popRef = useRef<HTMLSpanElement>(null);

  // paint 전에 방향을 확정해야 깜빡임이 없다.
  useLayoutEffect(() => {
    if (!open) return;
    const trigger = wrapRef.current?.getBoundingClientRect();
    const pop = popRef.current?.getBoundingClientRect();
    if (!trigger || !pop) return;
    const GAP = 16;
    const below = window.innerHeight - trigger.bottom;
    const above = trigger.top;
    setDirection(below < pop.height + GAP && above > below ? "up" : "down");
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (event: PointerEvent) => {
      if (!wrapRef.current?.contains(event.target as Node)) setOpen(false);
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") setOpen(false);
    };
    document.addEventListener("pointerdown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [open]);

  return (
    <span className="hint-wrap" ref={wrapRef}>
      <button
        type="button"
        className="hint-btn"
        aria-label={label}
        aria-expanded={open}
        onClick={() => setOpen((value) => !value)}
      >
        <Glyph icon={Info} size={15} />
      </button>
      {open && (
        <span className="hint-pop" data-align={align} data-dir={direction} ref={popRef} role="note">
          {children}
        </span>
      )}
    </span>
  );
}

function Panel({
  icon,
  title,
  count,
  tail,
  collapsible,
  defaultOpen = true,
  wide = false,
  children,
}: {
  icon: LucideIcon;
  title: string;
  count?: number;
  tail?: React.ReactNode;
  /** 자주 안 여는 패널은 접어 두어 스크롤을 줄인다. */
  collapsible?: boolean;
  defaultOpen?: boolean;
  wide?: boolean;
  children: React.ReactNode;
}) {
  const [open, setOpen] = useState(defaultOpen);
  const shown = !collapsible || open;
  const heading = (
    <>
      <Glyph icon={icon} size={17} className="panel-ico" />
      <h2 className="ny-card-title">{title}</h2>
      {count !== undefined && <span className="ny-badge ny-badge--accent">{count}</span>}
    </>
  );

  return (
    <section className={`panel${wide ? " panel-wide" : ""}`} data-collapsed={collapsible && !open}>
      <div className="panel-head">
        {collapsible ? (
          // 헤더 전체를 버튼으로 만들면 tail 버튼과 중첩되므로 제목 영역만 버튼으로 둔다.
          <button className="panel-toggle" type="button" aria-expanded={open} onClick={() => setOpen((v) => !v)}>
            {heading}
            <Glyph icon={ChevronDown} size={16} className="panel-chevron" />
          </button>
        ) : (
          heading
        )}
        {tail && <div className="head-tail">{tail}</div>}
      </div>
      {shown && <div className="panel-body">{children}</div>}
    </section>
  );
}

function Empty({ icon, title, note }: { icon: LucideIcon; title: string; note?: string }) {
  return (
    <div className="empty">
      <Glyph icon={icon} size={30} className="empty-ico" />
      <b>{title}</b>
      {note && <small>{note}</small>}
    </div>
  );
}

/* ── 상태 스트립 ────────────────────────────────── */
function StatusPanel({ status }: { status?: Status }) {
  const quota = status?.youtubeQuota;
  const units = quota?.estimatedUnits ?? 0;
  const percent = Math.min(100, (units / QUOTA_LIMIT) * 100);
  // 50% 미만에서는 굳이 알릴 필요가 없다 — 임계치를 넘을 때만 눈에 띄게 한다.
  const quotaLevel = percent >= 80 ? "danger" : percent >= 50 ? "warn" : "ok";
  const streams = status?.youtubeStreams ?? [];
  const polling = streams.filter((stream) => stream.polling).length;

  return (
    <div className="statusbar">
      {PLATFORMS.map((platform) => {
        const info = status?.platforms[platform];
        const state = info?.state ?? "loading";
        const isYouTube = platform === "youtube";
        return (
          <div className="statusbar-item" key={platform}>
            <BrandIcon platform={platform} size={18} />
            <span className="statusbar-name">{META[platform].label}</span>
            <span className="pill ny-badge" data-state={state} title={STATE_TEXT[state] ?? state}>
              <i className="ny-badge__dot" aria-hidden="true" />
              <span className="pill-text">{STATE_TEXT[state] ?? state}</span>
            </span>
            {info?.viewers !== undefined && (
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
              <Hint label="YouTube 스트림과 쿼터">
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
                  방송확인 {quota?.discoverCalls ?? 0}회 · 시청자 {quota?.viewerCalls ?? 0}회 · 수신{" "}
                  {quota?.listCalls ?? 0}회 · 전송 {quota?.insertCalls ?? 0}회
                </span>
                <span className="hint-row">
                  기준 {quota?.day ?? "-"} (태평양시) · 매일 태평양시 자정에 초기화
                </span>
                <br />
                쿼터는 <b>YouTube 전용</b>입니다. Twitch·CHZZK 에는 해당 개념이 없습니다. 공식 표에 라이브 스트리밍
                단가가 없어 이 값은 추정치이며, 정확한 소모량은 Google Cloud Console에서 확인하세요.
              </Hint>
            )}
            {info?.lastError && (
              <Hint label={`${META[platform].label} 오류 내용`}>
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

/* ── YouTube 스트림 선택 ────────────────────────── */
function elapsed(startedAt?: string): string | undefined {
  if (!startedAt) return undefined;
  const ms = Date.now() - new Date(startedAt).getTime();
  if (Number.isNaN(ms) || ms < 0) return undefined;
  return `${formatUptime(ms)} 방송 중`;
}

function StreamsPanel({
  streams,
  onToggle,
}: {
  streams: LiveStream[];
  onToggle: (stream: LiveStream) => void;
}) {
  return (
    <Panel
      icon={Radio}
      title="YouTube 스트림"
      count={streams.length}
      tail={
        <Hint label="스트림 선택 설명" align="right">
          동시 방송 중입니다. <b>봇을 붙일 스트림만 선택</b>하시면 됩니다. 선택한 스트림 수만큼 쿼터가 늘어납니다.
          <br />
          <br />
          방송이 하나뿐일 때는 자동으로 대상이 되며 이 패널은 표시되지 않습니다.
        </Hint>
      }
    >
      {streams.length === 0 ? (
        <Empty
          icon={VideoOff}
          title="진행 중인 방송이 없음"
          note="방송을 시작하면 1분 안에 자동으로 감지되어 여기 표시됨"
        />
      ) : (
        <div className="stream-list">
            {streams.map((stream) => (
              <article
                className="stream"
                key={stream.liveChatId}
                data-off={!stream.enabled}
                data-polling={stream.polling}
              >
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
      )}
    </Panel>
  );
}

/* ── 라이브 피드 ────────────────────────────────── */
const clock = (at: number) =>
  new Date(at).toLocaleTimeString("ko-KR", { hour: "2-digit", minute: "2-digit", hour12: false });

function FeedPanel({ feed }: { feed: FeedItem[] }) {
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
  }, [visible.length, showTime]);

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
        <Empty icon={EyeOff} title="필터에 걸려 표시할 메시지가 없음" note="위 필터에서 플랫폼을 다시 켜면 보입니다" />
      ) : visible.length === 0 ? (
        <div className="feed feed-idle">
          <Empty icon={MessageSquare} title="첫 채팅을 기다리고 있어요" note="계정을 연결하면 각 플랫폼의 채팅이 여기에 모입니다" />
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

/* ── 커스텀 명령어 ──────────────────────────────── */
function CommandsPanel({
  commands,
  prefix,
  onSave,
  onToggle,
  onDelete,
}: {
  commands: Custom[];
  prefix: string;
  onSave: (draft: Draft, id?: number) => Promise<boolean>;
  onToggle: (command: Custom) => void;
  onDelete: (command: Custom) => void;
}) {
  const [draft, setDraft] = useState(EMPTY_DRAFT);
  const [editingId, setEditingId] = useState<number>();
  // 추가폼은 기본으로 접어 둔다. 항상 펼쳐 두면 패널 높이의 대부분을 차지한다.
  const [formOpen, setFormOpen] = useState(false);
  const formRef = useRef<HTMLFormElement>(null);

  const reset = () => {
    setDraft(EMPTY_DRAFT);
    setEditingId(undefined);
    setFormOpen(false);
  };
  const startEdit = (command: Custom) => {
    const { id, ...rest } = command;
    setDraft({ ...rest, aliases: (rest.aliases ?? []).join(", ") });
    setEditingId(id);
    setFormOpen(true);
    formRef.current?.scrollIntoView({ behavior: "smooth", block: "center" });
  };
  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    const aliases = draft.aliases.split(",").map((alias) => alias.trim()).filter(Boolean);
    if (await onSave({ ...draft, aliases }, editingId)) reset();
  };
  const togglePlatform = (platform: Platform) =>
    setDraft({
      ...draft,
      platforms: draft.platforms.includes(platform)
        ? draft.platforms.filter((value) => value !== platform)
        : [...draft.platforms, platform],
    });

  return (
    <Panel
      icon={Zap}
      title="커스텀 명령어"
      count={commands.length}
      tail={
        <button
          className={formOpen ? "btn btn-sm ny-button ny-button--sm ny-button--secondary" : "btn btn-sm ny-button ny-button--sm"}
          type="button"
          onClick={() => (formOpen ? reset() : setFormOpen(true))}
        >
          <Glyph icon={formOpen ? X : Plus} size={15} />
          {formOpen ? "닫기" : "추가"}
        </button>
      }
    >
      {commands.length === 0 ? (
        <Empty icon={Sparkles} title="커스텀 명령어가 없음" note="오른쪽 위 추가 버튼으로 첫 명령어를 만들어보세요" />
      ) : (
        <div className="cmd-list">
          {commands.map((command) => (
            <article className="cmd" key={command.id} data-off={!command.enabled}>
              <div className="cmd-main">
                <div className="trigger-row">
                  <code className="trigger">
                    {prefix}
                    {command.trigger}
                  </code>
                  {(command.aliases ?? []).map((alias) => (
                    <code className="trigger trigger-alias" key={alias}>
                      {prefix}
                      {alias}
                    </code>
                  ))}
                </div>
                <p className="cmd-response">{command.response}</p>
                <div className="tags">
                  {command.privilegedOnly && <span className="tag ny-badge">
                      <Glyph icon={Crown} size={12} />
                      권한 필요
                    </span>}
                  {command.cooldownSec > 0 && <span className="tag ny-badge">
                      <Glyph icon={Timer} size={12} />
                      {command.cooldownSec}초
                    </span>}
                  {(command.platforms ?? []).length === 0 ? (
                    <span className="tag ny-badge">
                      <Glyph icon={Globe} size={12} />
                      전체
                    </span>
                  ) : (
                    (command.platforms ?? []).map((platform) => (
                      <span className="tag ny-badge" key={platform}>
                        <BrandIcon platform={platform} size={12} />
                        {META[platform].label}
                      </span>
                    ))
                  )}
                </div>
              </div>
              <div className="cmd-actions">
                <Switch
                  compact
                  checked={command.enabled}
                  onChange={() => onToggle(command)}
                  label={`${command.trigger} 활성화`}
                />
                <button
                  type="button"
                  className="btn-icon ny-button ny-button--icon"
                  onClick={() => startEdit(command)}
                  aria-label={`${command.trigger} 편집`}
                  title="편집"
                >
                  <Glyph icon={Pencil} />
                </button>
                <button
                  type="button"
                  className="btn-icon ny-button ny-button--icon ny-button--danger"
                  onClick={() => onDelete(command)}
                  aria-label={`${command.trigger} 삭제`}
                  title="삭제"
                >
                  <Glyph icon={Trash2} />
                </button>
              </div>
            </article>
          ))}
        </div>
      )}

      {formOpen && (
      <form className="form" onSubmit={submit} ref={formRef}>
        <div className="form-grid">
          <label className="field ny-field">
            <span>트리거 (공백 없이)</span>
            <input
              className="ny-input ny-input--mono"
              required
              value={draft.trigger}
              placeholder="예: 날씨"
              onChange={(event) => setDraft({ ...draft, trigger: event.target.value.trim() })}
            />
          </label>
          <label className="field ny-field">
            <span>
              별칭
              <Hint label="별칭 설명">
                쉼표로 구분해 여러 개를 넣을 수 있습니다. 별칭으로도 같은 응답이 실행됩니다. 트리거와 겹치는 값은
                저장할 때 자동으로 제외됩니다.
              </Hint>
            </span>
            <input
              className="ny-input ny-input--mono"
              value={draft.aliases}
              placeholder="예: 웨더, weather"
              onChange={(event) => setDraft({ ...draft, aliases: event.target.value })}
            />
          </label>
          <label className="field ny-field">
            <span>쿨다운 (초)</span>
            <input
              className="ny-input"
              type="number"
              min="0"
              value={draft.cooldownSec}
              onChange={(event) => setDraft({ ...draft, cooldownSec: Number(event.target.value) })}
            />
          </label>
        </div>

        <label className="field ny-field">
          <span>응답 · 변수: {"{author} {platform} {args} {channel}"}</span>
          <input
            className="ny-input"
            required
            value={draft.response}
            placeholder="{author}님 안녕하세요!"
            onChange={(event) => setDraft({ ...draft, response: event.target.value })}
          />
        </label>

        <div className="field ny-field">
          <span>
            동작 플랫폼
            <Hint label="동작 플랫폼 설명">
              선택하지 않으면 <b>모든 플랫폼</b>에서 동작합니다.
            </Hint>
          </span>
          <div className="chips">
            {PLATFORMS.map((platform) => (
              <button
                type="button"
                className="chip ny-chip"
                key={platform}
                aria-pressed={draft.platforms.includes(platform)}
                onClick={() => togglePlatform(platform)}
              >
                <BrandIcon platform={platform} size={17} />
                {META[platform].label}
              </button>
            ))}
          </div>
        </div>

        <Switch
          checked={draft.privilegedOnly}
          onChange={(next) => setDraft({ ...draft, privilegedOnly: next })}
          icon={<Glyph icon={Crown} size={16} />}
          label="권한 필요"
          note="방송자·모더레이터만 실행 가능"
        />

        <div className="form-actions">
          <button className="btn ny-button" type="submit">
            <Glyph icon={editingId ? Check : Plus} />
            {editingId ? "변경 저장" : "명령어 추가"}
          </button>
          <button className="btn ny-button ny-button--secondary" type="button" onClick={reset}>
            <Glyph icon={X} />
            취소
          </button>
        </div>
      </form>
      )}
    </Panel>
  );
}

/* ── 기본 명령어 · 설정 ─────────────────────────── */
function BuiltinPanel({
  builtins,
  prefix,
  onToggle,
}: {
  builtins: Builtin[];
  prefix: string;
  onToggle: (builtin: Builtin) => void;
}) {
  return (
    <Panel icon={Puzzle} title="기본 명령어" count={builtins.length} collapsible defaultOpen={false}>
      {builtins.length === 0 ? (
        <Empty icon={Puzzle} title="기본 명령어가 없음" />
      ) : (
        <div className="builtin-list">
          {builtins.map((builtin) => (
            <div className="builtin" key={builtin.name}>
              <div className="builtin-info">
                <b>
                  {prefix}
                  {builtin.name}
                </b>
                <small>
                  {builtin.description}
                  {(builtin.aliases ?? []).length > 0 && ` · 별칭: ${(builtin.aliases ?? []).join(", ")}`}
                </small>
              </div>
              <Switch
                compact
                checked={builtin.enabled}
                onChange={() => onToggle(builtin)}
                label={`${builtin.name} 활성화`}
              />
            </div>
          ))}
        </div>
      )}
    </Panel>
  );
}

function SettingsPanel({
  settings,
  setSettings,
  onSave,
  saving,
}: {
  settings: Settings;
  setSettings: (next: Settings) => void;
  onSave: () => void;
  saving: boolean;
}) {
  return (
    <Panel icon={SettingsIcon} title="설정" collapsible defaultOpen={false}>
      <label className="field ny-field" style={{ maxWidth: 220 }}>
        <span>명령어 접두사</span>
        <input
          className="ny-input ny-input--mono"
          value={settings.prefix}
          maxLength={10}
          onChange={(event) => setSettings({ ...settings, prefix: event.target.value })}
        />
      </label>

      <div className="field ny-field">
        <span>플랫폼 활성화 · 다음 시작부터 적용</span>
        {PLATFORMS.map((platform) => (
          <Switch
            key={platform}
            checked={settings.platformEnabled[platform]}
            onChange={(next) =>
              setSettings({
                ...settings,
                platformEnabled: { ...settings.platformEnabled, [platform]: next },
              })
            }
            icon={<BrandIcon platform={platform} size={16} />}
            label={META[platform].label}
          />
        ))}
      </div>

      {/* 스위치 라벨 안에 버튼을 두면 클릭이 토글로 새므로 Hint 는 라벨 밖에 둔다 */}
      <div className="switch-row">
        <Switch
          checked={settings.youtubePollingEnabled}
          onChange={(next) => setSettings({ ...settings, youtubePollingEnabled: next })}
          icon={<Glyph icon={Play} size={16} />}
          label="YouTube 수신"
          note="즉시 적용 · 방송 시작·종료를 자동 감지"
        />
        <Hint label="YouTube 수신 동작과 쿼터 설명">
          방송 중이 아니면 채팅 폴링을 하지 않고 1분마다 방송 여부만 확인합니다(약 1 unit). 동시 방송은 각각 별도
          채팅방으로 인식해 답장도 해당 방송으로 돌아갑니다.
          <br />
          <br />
          하루 기본 할당량은 10,000 units이며, 실질 병목은 채팅 읽기 폴링(호출당 약 5 units)입니다. 기본 20초 간격
          기준 하루 약 9.5시간 방송 분량이며, 응답 전송(추정 50 units)도 쿼터를 소모합니다.
        </Hint>
      </div>

      <div className="switch-row">
        <Switch
          checked={settings.viewerCountEnabled}
          onChange={(next) => setSettings({ ...settings, viewerCountEnabled: next })}
          label="동시 시청자 수 표시"
          note="상태 스트립에 시청자 수를 표시"
          icon={<Glyph icon={Eye} size={16} />}
        />
        <Hint label="시청자 수와 쿼터 설명">
          플랫폼별로 비용이 다릅니다.
          <br />
          <br />
          <b>CHZZK</b>는 채팅 이벤트에 함께 오므로 추가 비용이 없습니다.
          <br />
          <b>Twitch</b>는 1분마다 조회하며 쿼터가 아닌 레이트리밋만 사용합니다.
          <br />
          <b>YouTube</b>는 1분마다 조회에 <b>약 1 unit</b>을 소모하므로 하루 약 1,440 units가 추가로 듭니다.
        </Hint>
      </div>

      <div className="form-actions">

        <button className="btn ny-button" onClick={onSave} disabled={saving}>
          <Glyph icon={Check} />
          {saving ? "저장 중…" : "설정 저장"}
        </button>
      </div>
    </Panel>
  );
}
function ConnectionsPanel({ connections, api, refresh, notify }: { connections: Partial<Connections>; api: (path: string, options?: RequestInit) => Promise<unknown>; refresh(): Promise<void>; notify(text: string, kind?: "ok" | "error"): void }) {
  const [drafts, setDrafts] = useState<Record<Platform, Record<string, string>>>({ twitch: {}, chzzk: {}, youtube: {} });
  const update = (platform: Platform, key: string, value: string) => setDrafts((current) => ({ ...current, [platform]: { ...current[platform], [key]: value } }));
  const run = async (action: () => Promise<void>) => { try { await action(); } catch (error) { notify(error instanceof Error ? error.message : String(error), "error"); } };
  const save = (platform: Platform) => run(async () => { await api(`/connect/${platform}`, { method: "PUT", body: JSON.stringify(drafts[platform]) }); setDrafts((current) => ({ ...current, [platform]: {} })); await refresh(); notify("자격증명을 저장함"); });
  const authorize = (platform: "twitch" | "youtube") => run(async () => { const data = await api(`/connect/${platform}/authorize`, { method: "POST" }) as { url: string }; window.open(data.url, "_blank", "noopener,noreferrer"); });
  const reconnect = (platform: Platform) => run(async () => { const result = await api(`/connect/${platform}/reconnect`, { method: "POST" }) as { ok: boolean; error?: string }; if (!result.ok) throw new Error(result.error ?? "재연결 실패"); await refresh(); });
  const disconnect = (platform: Platform) => run(async () => { await api(`/connect/${platform}`, { method: "DELETE" }); setDrafts((current) => ({ ...current, [platform]: {} })); await refresh(); });
  const copy = async (value: string) => {
    try {
      await navigator.clipboard.writeText(value);
      notify("Redirect URI를 복사했습니다");
    } catch {
      notify("클립보드 복사에 실패했습니다. URI를 직접 선택해 복사하세요.", "error");
    }
  };
  return <Panel icon={Globe} title="계정 연결" collapsible defaultOpen={false} wide>
    <div className="connection-grid">{PLATFORMS.map((platform) => {
      const item = connections[platform] ?? {}; const fields = item.fields ?? {}; const state = item.status?.state ?? (item.configured ? "disconnected" : "unconfigured");
      const label = item.status?.state ? (STATE_TEXT[item.status.state] ?? item.status.state) : item.configured ? "설정됨" : "미설정";
      return <section className="connection-card" key={platform}><div className="connection-head"><BrandIcon platform={platform}/><b>{META[platform].label}</b><span className="pill ny-badge" data-state={state} title={label}>{label}</span></div>
        {platform !== "chzzk" && <>
          <label className="field ny-field"><span>Client ID</span><input className="ny-input" value={drafts[platform].clientId ?? fields.clientId ?? ""} onChange={(event) => update(platform, "clientId", event.target.value)}/></label>
          <label className="field ny-field"><span>Client Secret{fields.clientSecret?.set && " · 설정됨"}</span><input className="ny-input" type="password" autoComplete="off" value={drafts[platform].clientSecret ?? ""} onChange={(event) => update(platform, "clientSecret", event.target.value)}/></label>
        </>}
        {platform === "twitch" && <><label className="field ny-field"><span>방송 채널 로그인명</span><input className="ny-input" value={drafts.twitch.broadcasters ?? fields.broadcasters?.map((entry) => entry.login).join(", ") ?? ""} onChange={(event) => update("twitch", "broadcasters", event.target.value)}/></label><Hint label="Twitch 설정 안내">Redirect URI는 대시보드 포트까지 정확히 일치해야 하며 포트를 바꾸면 콘솔 재등록이 필요하다. 타 채널에서 실패하면 봇 계정을 해당 채널의 모더레이터로 지정한다.</Hint></>}
        {platform === "chzzk" && <>
          <p className="connection-note">
            <strong>계정 보호조치 위험이 있습니다.</strong> CHZZK는 네이버 로그인 쿠키를 쓰는 비공식 API로 연결합니다.
            방송 본계정과 분리된 봇 계정을 사용하세요. 쿠키는 <code>data/konayuki.db</code>에 평문으로 저장됩니다.
          </p>
          <label className="field ny-field"><span>채널 ID</span><input className="ny-input" value={drafts.chzzk.channelId ?? fields.channelId ?? ""} onChange={(event) => update("chzzk", "channelId", event.target.value)}/></label>
          <label className="field ny-field"><span>쿠키 블롭</span><textarea className="ny-textarea ny-textarea--mono" placeholder="NID_AUT=...; NID_SES=..." autoComplete="off" spellCheck={false} value={drafts.chzzk.cookieBlob ?? ""} onChange={(event) => update("chzzk", "cookieBlob", event.target.value)}/></label>
          <details>
            <summary>개별 쿠키 입력</summary>
            <label className="field ny-field"><span>NID_AUT{fields.nidAuth?.set && " · 설정됨"}</span><input className="ny-input" type="password" autoComplete="off" value={drafts.chzzk.nidAuth ?? ""} onChange={(event) => update("chzzk", "nidAuth", event.target.value)}/></label>
            <label className="field ny-field"><span>NID_SES{fields.nidSession?.set && " · 설정됨"}</span><input className="ny-input" type="password" autoComplete="off" value={drafts.chzzk.nidSession ?? ""} onChange={(event) => update("chzzk", "nidSession", event.target.value)}/></label>
          </details>
        </>}
        {platform === "chzzk" && fields.nickname && <Hint label="확인된 봇 계정">{fields.nickname}</Hint>}
        {platform === "youtube" && <>
          <label className="field ny-field"><span>Redirect URI</span><input className="ny-input" value={drafts.youtube.redirectUri ?? fields.redirectUri ?? ""} onChange={(event) => update("youtube", "redirectUri", event.target.value)}/></label>
          <p className="connection-note">
            봇은 YouTube Data API로 방송 정보와 실시간 채팅을 조회하고 명령어 응답을 전송합니다. 수신 채팅은 대시보드에 일시적으로 표시됩니다.{" "}
            <code>DEBUG</code>를 켜면 채팅 작성자와 메시지가 출력되며, 실행 방식에 따라 로컬 로그에 기록됩니다.
            Client Secret과 OAuth 토큰은 각각 <code>data/konayuki.db</code>와 <code>.tokens/youtube.json</code>에 평문으로 저장됩니다.
            연결을 해제하면 대시보드에서 저장한 자격증명이 삭제됩니다. 앱에 부여한 권한은{" "}
            <a className="ny-link" href="https://security.google.com/settings/security/permissions" target="_blank" rel="noopener noreferrer">Google 계정 설정</a>에서 철회할 수 있습니다.
          </p>
          <p className="connection-note">
            YouTube 연결에는 <a className="ny-link" href="https://www.youtube.com/t/terms" target="_blank" rel="noopener noreferrer">YouTube 서비스 약관</a>과{" "}
            <a className="ny-link" href="https://policies.google.com/privacy" target="_blank" rel="noopener noreferrer">Google 개인정보처리방침</a>이 적용됩니다.
          </p>
        </>}
        <details className="setup-guide"><summary>설정 방법</summary>{SETUP_GUIDES[platform]}{fields.redirectUri && <div className="redirect-uri"><code>{fields.redirectUri}</code><button className="btn btn-sm ny-button ny-button--sm ny-button--secondary" type="button" onClick={() => void copy(fields.redirectUri!)}><Glyph icon={Copy} size={14}/>복사</button></div>}</details>
        <div className="connection-actions"><button className="btn btn-sm ny-button ny-button--sm" type="button" onClick={() => void save(platform)}>저장</button>{platform !== "chzzk" && <button className="btn btn-sm ny-button ny-button--sm" type="button" onClick={() => void authorize(platform)}>연결</button>}<button className="btn btn-sm ny-button ny-button--sm ny-button--secondary" type="button" onClick={() => void reconnect(platform)}>재연결</button><button className="btn btn-sm ny-button ny-button--sm ny-button--danger" type="button" onClick={() => void disconnect(platform)}>연결 해제</button></div>
      </section>;
    })}</div>
  </Panel>;
}

/* ── 토큰 게이트 ────────────────────────────────── */
function Gate({
  onSubmit,
  error,
  theme,
  toggleTheme,
}: {
  onSubmit: (token: string) => void;
  error?: string;
  theme: string;
  toggleTheme: () => void;
}) {
  return (
    <main className="gate">
      <div className="gate-card">
        <span className="brand-mark">
          <Glyph icon={Snowflake} size={26} />
        </span>
        <div>
          <h1 className="ny-page-title">konayuki</h1>
          <p className="hint">통합 채팅 봇 대시보드</p>
        </div>
        <form
          onSubmit={(event) => {
            event.preventDefault();
            onSubmit(String(new FormData(event.currentTarget).get("token") ?? ""));
          }}
        >
          <label className="field ny-field">
            <span>대시보드 토큰</span>
            <input className="ny-input" name="token" type="password" placeholder="DASHBOARD_TOKEN" autoFocus required />
          </label>
          {error && (
            <div className="banner error" role="alert">
              <Glyph icon={CircleAlert} size={15} />
              <span>{error}</span>
            </div>
          )}
          <button className="btn ny-button" type="submit">
            접속
          </button>
        </form>
        <button className="btn ny-button ny-button--secondary" type="button" onClick={toggleTheme}>
          <Glyph icon={theme === "dark" ? Sun : Moon} size={17} />
          {theme === "dark" ? "라이트 모드" : "다크 모드"}
        </button>
      </div>
    </main>
  );
}

/* ── 앱 ─────────────────────────────────────────── */
function App() {
  const { theme, toggle } = useTheme();
  const { toasts, push } = useToasts();
  const [token, setToken] = useState(() => localStorage.getItem("dashboard-token") ?? "");
  const [connections, setConnections] = useState<Partial<Connections>>({});
  const [gateError, setGateError] = useState<string>();
  const [status, setStatus] = useState<Status>();
  const [commands, setCommands] = useState<Custom[]>([]);
  const [builtins, setBuiltins] = useState<Builtin[]>([]);
  const [settings, setSettings] = useState<Settings>({
    prefix: "!",
    platformEnabled: { twitch: true, chzzk: true, youtube: true },
    youtubePollingEnabled: true,
    viewerCountEnabled: false,
  });
  const [feed, setFeed] = useState<FeedItem[]>([]);
  const [saving, setSaving] = useState(false);
  const feedSeq = useRef(0);

  const api = async (path: string, options?: RequestInit) => {
    const response = await fetch(`/api${path}`, {
      ...options,
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}`, ...options?.headers },
    });
    if (!response.ok) throw new ApiError(await response.text(), response.status);
    return response.status === 204 ? undefined : response.json();
  };

  const load = async () => {
    const [nextStatus, commandData, nextSettings, nextConnections] = await Promise.all([api("/status"), api("/commands"), api("/settings"), api("/connect")]);
    setStatus(nextStatus); setCommands(commandData.custom ?? []); setBuiltins(commandData.builtin ?? []); setSettings(nextSettings ?? {}); setConnections(nextConnections ?? {});
  };

  // 토큰이 준비되면 초기 로드. 401 이면 게이트로 돌려보낸다.
  useEffect(() => {
    if (!token) return;
    localStorage.setItem("dashboard-token", token);
    void load().catch((error: unknown) => {
      if (error instanceof ApiError && error.status === 401) {
        setToken("");
        localStorage.removeItem("dashboard-token");
        setGateError("토큰이 올바르지 않음");
      } else {
        push(`불러오기 실패: ${String(error)}`, "error");
      }
    });
  }, [token]);

  // 상태·메시지 실시간 수신(SSE)
  useEffect(() => {
    if (!token) return;
    const stream = new EventSource(`/api/events?token=${encodeURIComponent(token)}`);
    stream.addEventListener("status", (event) => setStatus(JSON.parse((event as MessageEvent).data)));
    stream.addEventListener("message", (event) => {
      const message = JSON.parse((event as MessageEvent).data);
      // 새 메시지를 뒤에 붙인다 — 채팅처럼 아래에서 위로 흐른다.
      setFeed((list) =>
        [
          ...list,
          {
            key: (feedSeq.current += 1),
            platform: message.platform as Platform,
            author: message.author as string,
            text: message.text as string,
            privileged: Boolean(message.isPrivileged),
            at: Date.now(),
          },
        ].slice(-120),
      );
    });
    return () => stream.close();
  }, [token]);

  if (!token) {
    return (
      <>
        <Gate
          onSubmit={(value) => {
            setGateError(undefined);
            setToken(value);
          }}
          error={gateError}
          theme={theme}
          toggleTheme={toggle}
        />
        <Toasts toasts={toasts} />
      </>
    );
  }

  const fail = (error: unknown) => push(String(error instanceof Error ? error.message : error), "error");

  const saveCommand = async (draft: Draft, id?: number) => {
    try {
      await api(id ? `/commands/${id}` : "/commands", {
        method: id ? "PUT" : "POST",
        body: JSON.stringify(draft),
      });
      await load();
      push(id ? "명령어를 저장함" : "명령어를 추가함");
      return true;
    } catch (error) {
      fail(error);
      return false;
    }
  };

  const toggleCommand = async (command: Custom) => {
    try {
      await api(`/commands/${command.id}`, {
        method: "PUT",
        body: JSON.stringify({ ...command, enabled: !command.enabled }),
      });
      await load();
    } catch (error) {
      fail(error);
    }
  };

  const deleteCommand = async (command: Custom) => {
    if (!confirm(`"${command.trigger}" 명령어를 삭제할까요?`)) return;
    try {
      await api(`/commands/${command.id}`, { method: "DELETE" });
      await load();
      push("명령어를 삭제함");
    } catch (error) {
      fail(error);
    }
  };

  const toggleStream = async (stream: LiveStream) => {
    try {
      await api(`/youtube/streams/${encodeURIComponent(stream.liveChatId)}`, {
        method: "PUT",
        body: JSON.stringify({ enabled: !stream.enabled }),
      });
      push(stream.enabled ? `"${stream.title}" 대상에서 제외` : `"${stream.title}" 대상에 추가`);
    } catch (error) {
      fail(error);
    }
  };

  const toggleBuiltin = async (builtin: Builtin) => {
    try {
      await api(`/commands/builtin/${builtin.name}`, {
        method: "PUT",
        body: JSON.stringify({ enabled: !builtin.enabled }),
      });
      await load();
    } catch (error) {
      fail(error);
    }
  };

  const saveSettings = async () => {
    setSaving(true);
    try {
      await api("/settings", { method: "PUT", body: JSON.stringify(settings) });
      push("설정을 저장함");
    } catch (error) {
      fail(error);
    } finally {
      setSaving(false);
    }
  };

  const toggleActive = async () => {
    try {
      await api("/bot/active", { method: "PUT", body: JSON.stringify({ active: !status?.active }) });
      await load();
    } catch (error) { fail(error); }
  };

  return (
    <>
      <header className="topbar">
        <div className="topbar-inner">
          <div className="brand">
            <span className="brand-mark">
              <Glyph icon={Snowflake} size={20} />
            </span>
            <h1 className="ny-feed-title">konayuki</h1>
            <span className="brand-caption">통합 채팅 봇</span>
          </div>
          <div className="topbar-actions">
            <span className="uptime">
              <Glyph icon={Clock} size={13} />
              <span className="uptime-label">업타임</span> {formatUptime(status?.uptimeMs)}
            </span>
            <button type="button" className="btn btn-sm ny-button ny-button--sm ny-button--secondary" onClick={() => void toggleActive()}>
              <Glyph icon={Play} size={14} />
              {status?.active === false ? "봇 활성" : "봇 대기"}
            </button>
            <span className="pill ny-badge" data-state={status?.active === false ? "disconnected" : "connected"}>{status?.active === false ? "대기" : "활성"}</span>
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
              onClick={() => {
                localStorage.removeItem("dashboard-token");
                setToken("");
              }}
              aria-label="연결 해제"
              title="연결 해제"
            >
              <Glyph icon={LogOut} size={17} />
            </button>
          </div>
        </div>
      </header>

      <main className="shell">
        <div className="page-heading">
          <h2 className="ny-page-title">대시보드</h2>
          <p>채팅은 한곳에, 명령어는 한 번에.</p>
        </div>
        <ConnectionsPanel connections={connections} api={api} refresh={load} notify={push} />
        <StatusPanel status={status} />
        {/* 넓은 화면에서 2열이 되도록 열을 명시적으로 묶는다.
            좁은 화면에서는 두 묶음이 위아래로 쌓여 DOM 순서대로 보인다. */}
        <div className="col col-narrow">
          {/* 스트림 선택 패널은 동시 방송이 2개 이상일 때만 의미가 있다.
              0~1개일 때의 정보는 상단 스트립의 도움말에서 확인한다. */}
          {(status?.youtubeStreams.length ?? 0) >= 2 && (
            <StreamsPanel streams={status?.youtubeStreams ?? []} onToggle={toggleStream} />
          )}
          <FeedPanel feed={feed} />
          <SettingsPanel
            settings={settings}
            setSettings={setSettings}
            onSave={saveSettings}
            saving={saving}
          />
        </div>
        <div className="col col-wide">
          <CommandsPanel
            commands={commands}
            prefix={settings.prefix}
            onSave={saveCommand}
            onToggle={toggleCommand}
            onDelete={deleteCommand}
          />
          <BuiltinPanel builtins={builtins} prefix={settings.prefix} onToggle={toggleBuiltin} />
        </div>
      </main>

      <Toasts toasts={toasts} />
    </>
  );
}

function Toasts({ toasts }: { toasts: Toast[] }) {
  if (toasts.length === 0) return null;
  return (
    <div className="toast-wrap" role="status" aria-live="polite">
      {toasts.map((toast) => (
        <div className="toast" key={toast.id} data-kind={toast.kind}>
          <Glyph icon={toast.kind === "error" ? CircleAlert : CircleCheck} size={16} />
          {toast.text}
        </div>
      ))}
    </div>
  );
}

createRoot(document.getElementById("root")!).render(<App />);

// 설치형 앱으로 쓰기 위한 서비스워커 등록. 실패해도 대시보드 동작에는 영향이 없다.
if ("serviceWorker" in navigator) {
  window.addEventListener("load", () => void navigator.serviceWorker.register("/sw.js").catch(() => {}));
}
