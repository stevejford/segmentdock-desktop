import { cn } from "@cloudroom/shared-ui/lib/utils";
import { AgentMascot } from "@/components/agent/AgentMascot";
import type { AgentAction } from "@/lib/agent-activity";
import { ExpandableTimelineRow } from "./ExpandableTimelineRow.js";
import { TimelineReasoningDetail } from "./TimelineReasoningDetail.js";
import { TimelineStatusIndicator } from "./TimelineStatusIndicator.js";

const INDICATOR_HEADER_CLASS_NAME = "min-h-7 items-center text-[1rem]";

interface TimelineWorkingIndicatorProps {
  label?: string;
  isThinking?: boolean;
  details?: string;
  reasoningId?: string;
  identity?: string;
  action?: AgentAction;
  animate?: boolean;
}

export function TimelineWorkingIndicator({
  label,
  isThinking = false,
  details,
  reasoningId,
  identity,
  action,
  animate = true,
}: TimelineWorkingIndicatorProps) {
  const resolvedLabel = label ?? (isThinking ? "Thinking…" : "Working...");
  const hasDetails = (details?.trim().length ?? 0) > 0;
  const mascot = (
    <AgentMascot
      identity={identity}
      action={action ?? (isThinking ? "thinking" : "working")}
      animate={animate}
      size={28}
    />
  );

  if (isThinking || hasDetails) {
    return (
      <div className="mt-4">
        <ExpandableTimelineRow
          reasoningExpansionKey={reasoningId}
          expandable={hasDetails}
          leadingContent={mascot}
          headerClassName={cn(
            INDICATOR_HEADER_CLASS_NAME,
            hasDetails && "min-h-11",
          )}
          title={{
            segments: [
              { text: resolvedLabel, em: false, shimmer: true, truncate: true },
            ],
            decorations: [],
            tone: "default",
            action: null,
            plain: resolvedLabel,
          }}
          renderBody={() => <TimelineReasoningDetail text={details ?? ""} />}
        />
      </div>
    );
  }

  return (
    <TimelineStatusIndicator
      label={
        <>
          {mascot}
          <span className="min-w-0 break-words">{resolvedLabel}</span>
        </>
      }
      className={cn("mt-4 flex gap-2", INDICATOR_HEADER_CLASS_NAME)}
    />
  );
}
