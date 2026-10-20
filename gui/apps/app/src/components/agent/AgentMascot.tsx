import { useEffect, useRef, type CSSProperties } from "react";
import { cn } from "@cloudroom/shared-ui/lib/utils";
import { agentColorIndex, type AgentAction } from "@/lib/agent-activity";
import "./AgentMascot.css";

const COLORS = ["cyan", "coral", "orange", "violet"] as const;
const observed = new Map<Element, boolean>();
let observer: IntersectionObserver | undefined;

function syncVisibility() {
  for (const [element, visible] of observed)
    element.setAttribute("data-visible", String(visible && !document.hidden));
}

function observe(element: Element) {
  if (!observed.size)
    document.addEventListener("visibilitychange", syncVisibility);
  observed.set(element, false);
  if (typeof IntersectionObserver === "undefined") {
    observed.set(element, true);
    syncVisibility();
  } else {
    observer ??= new IntersectionObserver((entries) => {
      for (const entry of entries) {
        if (observed.has(entry.target))
          observed.set(entry.target, entry.isIntersecting);
      }
      syncVisibility();
    });
    observer.observe(element);
  }
  return () => {
    observer?.unobserve(element);
    observed.delete(element);
    if (!observed.size) {
      document.removeEventListener("visibilitychange", syncVisibility);
      observer?.disconnect();
      observer = undefined;
    }
  };
}

function ActivityProp({ action }: { action: AgentAction }) {
  switch (action) {
    case "reading":
      return (
        <g className="mascot-book">
          <path
            d="M15 81Q35 75 55 86Q75 75 95 81V110Q75 104 55 114Q35 104 15 110Z"
            fill="var(--mascot-paper)"
          />
          <path d="M55 86V113M25 89L44 92M25 98L44 101M66 92L85 89M66 101L85 98" />
          <path
            className="mascot-scan"
            d="M25 96H85"
            stroke="var(--mascot-color)"
          />
        </g>
      );
    case "searching":
      return (
        <g className="mascot-lens">
          <circle
            cx="86"
            cy="82"
            r="18"
            fill="var(--mascot-paper)"
            fillOpacity=".95"
          />
          <path d="M98 96L111 110" strokeWidth="8" />
          <path d="M78 77Q81 71 88 73" stroke="var(--mascot-color)" />
        </g>
      );
    case "coding":
      return (
        <g>
          <rect
            x="7"
            y="83"
            width="99"
            height="29"
            rx="7"
            fill="var(--mascot-paper)"
          />
          <path
            d="M18 94H27M36 94H45M54 94H63M72 94H81M90 94H96M25 103H85"
            strokeWidth="3"
          />
          <ellipse
            className="mascot-type-left"
            cx="32"
            cy="83"
            rx="12"
            ry="8"
            fill="var(--mascot-color)"
          />
          <ellipse
            className="mascot-type-right"
            cx="82"
            cy="83"
            rx="12"
            ry="8"
            fill="var(--mascot-color)"
          />
        </g>
      );
    case "editing":
      return (
        <g className="mascot-pencil">
          <path
            d="M70 108L80 84L107 47Q112 42 117 47Q122 52 117 57L90 94Z"
            fill="var(--mascot-paper)"
          />
          <path d="M80 84L90 94M76 99L83 104M108 49L116 57" />
          <path
            className="mascot-pencil-line"
            d="M30 111H67"
            stroke="var(--mascot-color)"
          />
        </g>
      );
    case "painting":
      return (
        <g>
          <path
            d="M14 101C7 89 23 79 41 86C54 90 53 104 43 104H32C30 116 18 112 14 101Z"
            fill="var(--mascot-paper)"
          />
          <circle cx="23" cy="94" r="3" fill="#08d5ee" stroke="none" />
          <circle cx="36" cy="94" r="3" fill="#ff6085" stroke="none" />
          <g className="mascot-brush">
            <path
              d="M84 97L106 53"
              stroke="var(--mascot-paper)"
              strokeWidth="9"
            />
            <path d="M80 91Q72 91 72 107Q89 110 90 99Z" fill="#ad82ff" />
          </g>
        </g>
      );
    case "planning":
      return (
        <g className="mascot-list">
          <rect
            x="51"
            y="71"
            width="54"
            height="46"
            rx="7"
            fill="var(--mascot-paper)"
          />
          <path d="M61 83L65 87L71 79M61 99L65 103L71 95M79 84H95M79 100H95" />
          <path
            className="mascot-check"
            d="M61 99L65 103L71 95"
            stroke="var(--mascot-color)"
          />
        </g>
      );
    case "delegating":
      return (
        <g>
          <g className="mascot-buddy">
            <rect
              x="76"
              y="67"
              width="43"
              height="43"
              rx="12"
              fill="var(--mascot-buddy)"
              stroke="none"
            />
            <path d="M87 80V87M107 80V87" strokeWidth="5" />
            <path d="M92 94Q97 100 102 94" />
          </g>
          <rect
            className="mascot-handoff"
            x="46"
            y="91"
            width="23"
            height="19"
            rx="4"
            fill="var(--mascot-paper)"
          />
          <path d="M51 97H63M51 103H59" strokeWidth="2" />
        </g>
      );
    case "transferring":
      return (
        <g>
          <path
            d="M23 104C10 104 9 85 22 84C25 69 47 70 51 83C66 80 74 103 57 104Z"
            fill="var(--mascot-paper)"
          />
          <path
            className="mascot-upload"
            d="M40 104V85M32 93L40 85L48 93"
            stroke="var(--mascot-color)"
          />
          <circle
            className="mascot-transfer-dot"
            cx="91"
            cy="92"
            r="5"
            fill="var(--mascot-buddy)"
            stroke="none"
          />
        </g>
      );
    case "thinking":
      return (
        <g>
          <path
            className="mascot-thinking-hand"
            d="M76 88Q68 77 63 87L69 95Q76 102 83 94"
            fill="var(--mascot-color)"
          />
          <circle
            className="mascot-thought"
            cx="103"
            cy="13"
            r="7"
            fill="var(--mascot-paper)"
            stroke="none"
          />
          <circle
            cx="91"
            cy="27"
            r="3"
            fill="var(--mascot-paper)"
            stroke="none"
          />
        </g>
      );
    case "waiting":
      return (
        <g className="mascot-wait-hand">
          <path
            d="M94 99V75Q94 69 99 73V86V68Q102 63 105 68V86V72Q109 66 111 73V89Q121 83 119 90L113 103Q109 111 102 107Z"
            fill="var(--mascot-color)"
          />
        </g>
      );
    case "compacting":
      return (
        <g className="mascot-papers">
          <path d="M24 82H86V112H24Z" fill="var(--mascot-paper)" />
          <path d="M17 87H79V117H17Z" fill="var(--mascot-paper)" />
          <path d="M28 98H66M28 107H53" />
        </g>
      );
    case "error":
      return (
        <g>
          <circle cx="99" cy="98" r="17" fill="var(--mascot-paper)" />
          <path
            d="M99 87V98M99 106V107"
            stroke="var(--destructive, #e55757)"
            strokeWidth="5"
          />
        </g>
      );
    case "paused":
      return (
        <g>
          <rect
            x="83"
            y="80"
            width="30"
            height="33"
            rx="9"
            fill="var(--mascot-paper)"
          />
          <path d="M93 90V104M103 90V104" />
        </g>
      );
    case "success":
      return (
        <g className="mascot-wave">
          <path
            d="M91 87L99 76Q103 71 107 76L115 89Q120 100 108 106Q96 108 91 98Z"
            fill="var(--mascot-color)"
          />
        </g>
      );
    default:
      return (
        <g className="mascot-working-hand">
          <ellipse cx="101" cy="88" rx="9" ry="12" fill="var(--mascot-color)" />
        </g>
      );
  }
}

export function AgentMascot({
  identity = "segmentdock",
  action = "idle",
  animate = false,
  className,
  color,
  size = 24,
}: {
  identity?: string;
  action?: AgentAction;
  animate?: boolean;
  className?: string;
  color?: (typeof COLORS)[number];
  size?: number | string;
}) {
  const ref = useRef<HTMLSpanElement>(null);
  const moving = animate && !["idle", "paused", "error", "success"].includes(action);
  useEffect(() => {
    if (!moving || !ref.current) return;
    return observe(ref.current);
  }, [moving]);
  return (
    <span
      ref={ref}
      aria-hidden="true"
      className={cn("agent-mascot", className)}
      data-action={action}
      data-color={color ?? COLORS[agentColorIndex(identity)]}
      data-animate={moving}
      style={{ "--mascot-size": typeof size === "number" ? `${size}px` : size } as CSSProperties}
    >
      <span className="mascot-actor">
        <span className="mascot-body" />
        <svg
          className="mascot-face"
          viewBox="0 0 100 100"
          fill="none"
          focusable="false"
        >
          <g className="mascot-gaze">
            <g className="mascot-eyes">
              <rect x="24" y="31" width="12" height="23" rx="6" />
              <rect x="64" y="31" width="12" height="23" rx="6" />
            </g>
            <path
              className="mascot-happy-eyes"
              d="M24 44Q30 30 36 44M64 44Q70 30 76 44"
            />
            <path
              className="mascot-closed-eyes"
              d="M23 46Q30 50 37 46M63 46Q70 50 77 46"
            />
            <path className="mascot-brows" d="M23 23L37 20M63 20L77 23" />
          </g>
          <path className="mascot-smile" d="M37 65Q50 81 63 65" />
          <path className="mascot-grin" d="M35 63H65C65 88 35 88 35 63Z" />
          <path className="mascot-flat-mouth" d="M44 71H56" />
          <path className="mascot-frown" d="M38 73Q50 64 62 73" />
        </svg>
      </span>
      <svg
        className="mascot-prop"
        viewBox="0 0 120 120"
        fill="none"
        stroke="var(--mascot-ink)"
        strokeWidth="4"
        strokeLinecap="round"
        strokeLinejoin="round"
        focusable="false"
      >
        <ActivityProp action={action} />
      </svg>
    </span>
  );
}
