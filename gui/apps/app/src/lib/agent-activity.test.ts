import { describe, expect, it } from "vitest";
import type {
  TimelineCommandWorkRow,
  TimelineImageGenerationWorkRow,
  TimelineToolWorkRow,
} from "@cloudroom/server-contract";
import { timelineAgentActivity, sidebarAgentActivity } from "./agent-activity";

const base = {
  id: "row",
  threadId: "thread",
  turnId: "turn",
  sourceSeqStart: 1,
  sourceSeqEnd: 2,
  startedAt: 1,
  createdAt: 1,
  kind: "work" as const,
  callId: "call",
  completedAt: null,
};
const command: TimelineCommandWorkRow = {
  ...base,
  workKind: "command",
  status: "pending",
  command: "anything",
  cwd: null,
  source: null,
  output: "",
  exitCode: null,
  approvalStatus: null,
  activityIntents: [],
};

describe("activity truth", () => {
  it("uses a failed outcome instead of the provider's optimistic completed wording", () => {
    const row: TimelineImageGenerationWorkRow = {
      ...base,
      workKind: "image-generation",
      status: "error",
      error: "Provider failed",
      prompt: null,
      path: null,
      transparentBackground: false,
      presentation: {
        label: { pending: "Generating image", completed: "Generated image" },
        icon: { glyph: "Palette" },
      },
    };
    expect(timelineAgentActivity(row)).toEqual({
      action: "error",
      animate: false,
    });
  });

  it("shows permission waiting and never keeps typing after interruption", () => {
    const waiting = {
      ...command,
      approvalStatus: "waiting_for_approval" as const,
    };
    expect(timelineAgentActivity(waiting)).toEqual({
      action: "waiting",
      animate: true,
    });
    expect(
      timelineAgentActivity({ ...waiting, status: "interrupted" }),
    ).toEqual({ action: "paused", animate: false });
  });

  it("uses provider activity intent rather than guessing from command text", () => {
    expect(
      timelineAgentActivity({
        ...command,
        activityIntents: [
          {
            type: "read",
            name: "fileRead",
            command: "anything",
            path: "src/main.ts",
          },
        ],
      })?.action,
    ).toBe("reading");
    expect(
      timelineAgentActivity({
        ...command,
        activityIntents: [
          { type: "search", query: "login", path: null, command: "anything" },
        ],
      })?.action,
    ).toBe("searching");
    expect(
      timelineAgentActivity({
        ...command,
        command: "echo 'search and read files'",
      })?.action,
    ).toBe("coding");
  });

  it("keeps an unknown tool generic even when its label resembles a known activity", () => {
    const row: TimelineToolWorkRow = {
      ...base,
      workKind: "tool",
      status: "pending",
      toolName: "custom-tool",
      toolArgs: null,
      output: "",
      approvalStatus: null,
      presentation: { label: { pending: "Running tests", completed: "Tests passed" }, icon: { glyph: "Terminal" } },
    };
    expect(timelineAgentActivity(row)).toEqual({
      action: "working",
      animate: true,
    });
  });

  it("stops historical action loops and preserves settled errors in the sidebar", () => {
    expect(timelineAgentActivity({ ...command, status: "completed" })).toEqual({
      action: "coding",
      animate: false,
    });
    expect(sidebarAgentActivity("queued-failed")).toEqual({
      action: "error",
      animate: false,
    });
    expect(sidebarAgentActivity("waiting-for-input")).toEqual({
      action: "waiting",
      animate: true,
    });
    expect(sidebarAgentActivity("queued-failed", "running")).toEqual({ action: "error", animate: false });
  });

  it("waits for a requested stop before showing the stopped pose", () => {
    const row = { id: "stop", threadId: "thread", turnId: null, sourceSeqStart: 1, sourceSeqEnd: 1, startedAt: 1, createdAt: 1, kind: "system" as const, systemKind: "operation" as const, operationKind: "thread-interrupted" as const, title: "Stop requested", detail: null, completedAt: null };
    expect(timelineAgentActivity({ ...row, status: "pending" })).toEqual({ action: "waiting", animate: true });
    expect(timelineAgentActivity({ ...row, status: "interrupted" })).toEqual({ action: "paused", animate: false });
  });
});
