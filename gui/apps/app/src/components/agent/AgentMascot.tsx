import { useEffect, useRef, type CSSProperties } from "react";
import { cn } from "@cloudroom/shared-ui/lib/utils";
import { agentColorIndex, type AgentAction } from "@/lib/agent-activity";
import { AgentSpriteFrame } from "./AgentSpriteFrame";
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

export function AgentMascot({
  identity = "segmentdock",
  action = "idle",
  animate = false,
  className,
  color,
  size = 44,
}: {
  identity?: string;
  action?: AgentAction;
  animate?: boolean;
  className?: string;
  color?: (typeof COLORS)[number];
  size?: number | string;
}) {
  const ref = useRef<HTMLSpanElement>(null);
  const moving =
    animate && !["idle", "paused", "error", "success"].includes(action);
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
      style={
        {
          "--mascot-size": typeof size === "number" ? `${size}px` : size,
        } as CSSProperties
      }
    >
      <svg className="mascot-viewport" viewBox="0 0 120 120" focusable="false">
        <svg
          className="mascot-sprite-strip"
          width="960"
          height="120"
          viewBox="0 0 960 120"
          overflow="visible"
        >
          {Array.from({ length: moving ? 8 : 1 }, (_, frame) => (
            <g key={frame} transform={`translate(${frame * 120} 0)`}>
              <AgentSpriteFrame action={action} frame={frame} />
            </g>
          ))}
        </svg>
      </svg>
    </span>
  );
}
