import type { StateMeta } from "@/lib/config";

type IconName = StateMeta["icon"] | "pending" | "gear" | "search";

export function StateIcon({
  name,
  className = "h-5 w-5",
  title,
}: {
  name: IconName;
  className?: string;
  title?: string;
}) {
  const common = {
    className,
    viewBox: "0 0 24 24",
    fill: "none",
    stroke: "currentColor",
    strokeWidth: 1.8,
    strokeLinecap: "round" as const,
    strokeLinejoin: "round" as const,
    role: title ? "img" : undefined,
    "aria-hidden": title ? undefined : true,
  };

  if (name === "check") {
    return (
      <svg {...common}>
        {title ? <title>{title}</title> : null}
        <circle cx="12" cy="12" r="9" />
        <path d="M8 12.5l2.6 2.6L16 9.5" />
      </svg>
    );
  }

  if (name === "ripple") {
    return (
      <svg {...common}>
        {title ? <title>{title}</title> : null}
        <circle cx="12" cy="12" r="9" />
        <circle cx="12" cy="12" r="2" fill="currentColor" stroke="none" />
        <path d="M6.5 15.5c1.5 0 1.8-1.4 3.2-1.4" />
      </svg>
    );
  }

  if (name === "waves") {
    return (
      <svg {...common}>
        {title ? <title>{title}</title> : null}
        <circle cx="12" cy="12" r="9" />
        <path d="M6.5 10.5c1.4 0 1.4-1.6 2.8-1.6s1.4 1.6 2.8 1.6 1.4-1.6 2.8-1.6 1.4 1.6 2.8 1.6" />
        <path d="M6.5 15c1.4 0 1.4-1.6 2.8-1.6s1.4 1.6 2.8 1.6 1.4-1.6 2.8-1.6 1.4 1.6 2.8 1.6" />
      </svg>
    );
  }

  if (name === "alert") {
    return (
      <svg {...common}>
        {title ? <title>{title}</title> : null}
        <path d="M12 4.5L21 20H3z" />
        <path d="M12 10v4.5" />
        <circle cx="12" cy="17.2" r="0.9" fill="currentColor" stroke="none" />
      </svg>
    );
  }

  if (name === "smoke") {
    return (
      <svg {...common}>
        {title ? <title>{title}</title> : null}
        <path d="M8 18c2.2 0 2.2-2.4 4.4-2.4S14.6 18 16.8 18" />
        <path d="M8.5 13.6c2 0 2-2.6 4-2.6s2 2.6 4 2.6" />
        <path d="M10 9.4c1.5 0 1.5-2.4 3-2.4s1.5 2.4 3 2.4" />
        <path d="M5 20.5h14" />
      </svg>
    );
  }

  if (name === "search") {
    // 미탐지: 돋보기 — "냄비를 찾지 못했다"를 색이 아니라 그림으로도 보여 준다.
    return (
      <svg {...common}>
        {title ? <title>{title}</title> : null}
        <circle cx="10.5" cy="10.5" r="6.5" />
        <path d="M15.2 15.2L21 21" />
      </svg>
    );
  }

  if (name === "gear") {
    return (
      <svg {...common}>
        {title ? <title>{title}</title> : null}
        <circle cx="12" cy="12" r="3" />
        <path d="M19.4 15a1.7 1.7 0 0 0 .34 1.87l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.7 1.7 0 0 0-1.87-.34 1.7 1.7 0 0 0-1.03 1.56V21a2 2 0 1 1-4 0v-.09a1.7 1.7 0 0 0-1.11-1.56 1.7 1.7 0 0 0-1.87.34l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06A1.7 1.7 0 0 0 4.6 15a1.7 1.7 0 0 0-1.56-1.03H3a2 2 0 1 1 0-4h.09A1.7 1.7 0 0 0 4.6 9a1.7 1.7 0 0 0-.34-1.87l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06A1.7 1.7 0 0 0 9 4.6a1.7 1.7 0 0 0 1.03-1.56V3a2 2 0 1 1 4 0v.09A1.7 1.7 0 0 0 15 4.6a1.7 1.7 0 0 0 1.87-.34l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06A1.7 1.7 0 0 0 19.4 9v.09A1.7 1.7 0 0 0 21 10h.09a2 2 0 1 1 0 4H21a1.7 1.7 0 0 0-1.6 1z" />
      </svg>
    );
  }

  // pending: 판정 전 / 판정 보류
  return (
    <svg {...common} strokeDasharray="3 3">
      {title ? <title>{title}</title> : null}
      <circle cx="12" cy="12" r="9" />
    </svg>
  );
}
