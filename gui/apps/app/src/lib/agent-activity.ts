import { isBackgroundCommandTaskType } from "@cloudroom/domain";
import type { ThreadListIndicatorKind } from "@cloudroom/client-core";
import type {
  ThreadTimelineViewRow,
  TimelineViewWorkRow,
} from "@cloudroom/thread-view";

export type AgentAction =
  | "idle"
  | "working"
  | "thinking"
  | "reading"
  | "searching"
  | "coding"
  | "editing"
  | "painting"
  | "delegating"
  | "planning"
  | "transferring"
  | "waiting"
  | "compacting"
  | "success"
  | "error"
  | "paused";

export interface AgentActivity {
  action: AgentAction;
  animate: boolean;
}

export function agentColorIndex(identity: string): number {
  let hash = 0;
  for (const letter of identity)
    hash = (Math.imul(hash, 31) + letter.charCodeAt(0)) | 0;
  return (hash >>> 0) % 4;
}

function workAction(row: TimelineViewWorkRow): AgentAction {
  switch (row.workKind) {
    case "command": {
      const intent = row.activityIntents.find(
        (item) => item.type !== "unknown",
      );
      return intent?.type === "search"
        ? "searching"
        : intent
          ? "reading"
          : "coding";
    }
    case "file-read":
    case "image-view":
    case "web-fetch":
      return "reading";
    case "search":
      return row.mode === "content" ? "searching" : "reading";
    case "web-search":
      return "searching";
    case "file-change":
      return "editing";
    case "image-generation":
      return "painting";
    case "delegation":
      return "delegating";
    case "workflow":
      return isBackgroundCommandTaskType(row.taskType)
        ? "coding"
        : "delegating";
    case "plan-steps":
      return "planning";
    case "approval":
      return row.approvalKind === "permission-grant" && row.lifecycle === "resolving" ? "transferring" : "waiting";
    case "question":
      return row.lifecycle === "resolving" ? "transferring" : "waiting";
    case "tool":
    case "extension":
      return "working";
  }
}

export function timelineAgentActivity(
  row: ThreadTimelineViewRow,
): AgentActivity | null {
  if (row.kind === "conversation") return null;
  if (
    row.status === "error" ||
    (row.kind === "system" && row.systemKind === "error")
  )
    return { action: "error", animate: false };
  if (row.status === "interrupted") return { action: "paused", animate: false };
  if (row.kind === "work") {
    if (
      ("approvalStatus" in row && row.approvalStatus === "denied") ||
      (row.workKind === "approval" && row.lifecycle === "denied")
    )
      return { action: "error", animate: false };
    if (
      "approvalStatus" in row &&
      row.approvalStatus === "waiting_for_approval" &&
      row.status === "pending"
    )
      return { action: "waiting", animate: true };
    return {
      action:
        row.status === "completed" &&
        (row.workKind === "approval" || row.workKind === "question")
          ? "success"
          : workAction(row),
      animate: row.status === "pending",
    };
  }
  if (row.kind === "system") {
    if (row.systemKind === "debug") return null;
    if (row.systemKind === "reconnect")
      return { action: "waiting", animate: row.status === "pending" };
    if (row.systemKind !== "operation") return null;
    switch (row.operationKind) {
      case "reasoning":
        return { action: "thinking", animate: row.status === "pending" };
      case "compaction":
      case "context-clear":
        return { action: "compacting", animate: row.status === "pending" };
      case "thread-provisioning":
        return { action: "transferring", animate: row.status === "pending" };
      case "parent-change":
        return { action: "delegating", animate: row.status === "pending" };
      case "thread-interrupted":
        return { action: row.status === "pending" ? "waiting" : "paused", animate: row.status === "pending" };
      case "warning":
      case "deprecation":
        return { action: "error", animate: false };
      default:
        return { action: "working", animate: row.status === "pending" };
    }
  }
  if (row.status === "pending") {
    for (let index = (row.children?.length ?? 0) - 1; index >= 0; index--) {
      const child = row.children?.[index];
      if (child && child.kind !== "conversation" && child.status === "pending")
        return timelineAgentActivity(child);
    }
  }
  return {
    action: row.status === "pending" ? "working" : "success",
    animate: row.status === "pending",
  };
}

export function sidebarAgentActivity(
  kind: ThreadListIndicatorKind,
  pluginTone?: "default" | "running" | "success" | "error",
): AgentActivity {
  if (kind === "unread-error" || kind === "queued-failed") return { action: "error", animate: false };
  if (pluginTone === "error") return { action: "error", animate: false };
  if (pluginTone === "success") return { action: "success", animate: false };
  if (pluginTone === "running") return { action: "working", animate: true };
  switch (kind) {
    case "waiting-for-input":
    case "queued-waiting":
      return { action: "waiting", animate: true };
    case "workflow":
    case "background-agent":
      return { action: "delegating", animate: true };
    case "background-command":
      return { action: "coding", animate: true };
    case "plan-mode":
    case "goal":
      return { action: "planning", animate: true };
    case "runtime":
    case "working-draft":
      return { action: "working", animate: true };
    case "unread-success":
      return { action: "success", animate: false };
    case "draft":
    case "none":
      return { action: "idle", animate: false };
  }
}
