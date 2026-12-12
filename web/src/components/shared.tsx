import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { ChevronDown, Info, type LucideIcon } from "lucide-react";
import { siTwitch, siYoutube } from "simple-icons";
import type { Platform } from "../types";

// 브랜드 마크·색상은 simple-icons(CC0)에서 가져온다.
// CHZZK 는 simple-icons 에 없어서(2026-07 확인) 직접 그린 마크를 쓴다.
// scale: simple-icons 경로는 24x24 를 꽉 채우므로 축소해 배경 여백을 만든다.
//        직접 그린 CHZZK 마크는 이미 여백을 포함하므로 그대로 둔다.
export const META: Record<Platform, { label: string; brand: string; path: string; scale: number }> = {
  twitch: { label: "Twitch", brand: `#${siTwitch.hex}`, path: siTwitch.path, scale: 0.62 },
  chzzk: { label: "CHZZK", brand: "#00d68f", path: "M13.9 4.9 7.3 13.6h3.6l-1 5.5 6.8-8.9h-3.7l.9-5.3Z", scale: 1 },
  youtube: { label: "YouTube", brand: `#${siYoutube.hex}`, path: siYoutube.path, scale: 0.62 },
};

/** 플랫폼 식별용 사각 브랜드 아이콘. 브랜드 색 배경 + 흰색 마크. */
export function BrandIcon({ platform, size = 16 }: { platform: Platform; size?: number }) {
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
export const STATE_TEXT: Record<string, string> = {
  connected: "연결됨",
  readonly: "읽기 전용",
  disconnected: "끊김",
  reconnecting: "재연결 중",
  unconfigured: "미설정",
  error: "오류",
  loading: "확인 중",
};

/* ── 아이콘 ─────────────────────────────────────────
   UI 아이콘은 lucide-react(ISC), 브랜드 마크는 simple-icons(CC0)를 쓴다.
   이모지는 OS 별로 모양·톤이 달라져 쓰지 않는다. */
const ICON_STROKE = 1.75;

/** 패널 머리말·빈 상태 등에서 쓰는 아이콘 렌더 헬퍼. */
export function Glyph({ icon: Icon, size = 16, className }: { icon: LucideIcon; size?: number; className?: string }) {
  return <Icon size={size} strokeWidth={ICON_STROKE} className={className} aria-hidden="true" />;
}

/* ── 공용 컴포넌트 ──────────────────────────────── */
export function Switch({
  checked,
  onChange,
  label,
  note,
  compact,
  disabled,
  icon,
}: {
  checked: boolean;
  onChange: (next: boolean) => void;
  /** 화면에 보이는 문구이자 compact 모드의 aria-label — 문자열만 받는다. */
  label: string;
  note?: string;
  compact?: boolean;
  disabled?: boolean;
  icon?: React.ReactNode;
}) {
  // compact 모드는 트랙만 노출하고 라벨은 스크린리더용 aria-label 로 전달한다.
  return (
    <label className="switch" title={compact ? label : undefined}>
      <input
        className="ny-switch"
        type="checkbox"
        checked={checked}
        disabled={disabled}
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
export function MarqueeText({ text, className }: { text: string; className?: string }) {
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
export function Hint({ label, align = "left", children }: { label: string; align?: "left" | "right"; children: React.ReactNode }) {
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

export function Panel({
  icon,
  title,
  count,
  tail,
  collapsible,
  defaultOpen = true,
  children,
}: {
  icon: LucideIcon;
  title: string;
  count?: number;
  tail?: React.ReactNode;
  /** 자주 안 여는 패널은 접어 두어 스크롤을 줄인다. */
  collapsible?: boolean;
  defaultOpen?: boolean;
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
    <section className="panel" data-collapsed={collapsible && !open}>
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

export function Empty({ icon, title }: { icon: LucideIcon; title: string }) {
  return (
    <div className="empty">
      <Glyph icon={icon} size={30} className="empty-ico" />
      <b>{title}</b>
    </div>
  );
}
