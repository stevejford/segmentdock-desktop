import { useState } from "react";
import { Button } from "@cloudroom/shared-ui/button";
import { AgentMascot } from "./AgentMascot";
import { TimelineWorkingIndicator } from "@/components/thread/timeline/TimelineWorkingIndicator";
import { CloudQuotaRecoveryNotice } from "@/components/CloudQuotaRecoveryNotice";
import { CloudUsageLimitNotice } from "@/components/CloudUsageLimitNotice";
import { SegmentDockLogo } from "./SegmentDockLogo";
import { Icon } from "@cloudroom/shared-ui/icon";
import type { AgentAction } from "@/lib/agent-activity";
import { makeThread } from "../../../.ladle/story-fixtures";
import { ProjectCopyNotice } from "@/components/thread/ProjectCopyNotice";
import {
  TeleportLocalNotice,
  TeleportNotice,
} from "@/components/thread/TeleportNotice";
import { TimelineStatusIndicator } from "@/components/thread/timeline/TimelineStatusIndicator";

export default { title: "SegmentDock/Agent activity" };

const ACTIVITIES: { action: AgentAction; label: string }[] = [
  { action: "thinking", label: "Thinking…" },
  { action: "reading", label: "Reading project files" },
  { action: "searching", label: "Searching the web" },
  { action: "coding", label: "Running a command" },
  { action: "editing", label: "Editing a file" },
  { action: "painting", label: "Generating an image" },
  { action: "delegating", label: "Running a subagent" },
  { action: "planning", label: "Updating the plan" },
  { action: "transferring", label: "Teleporting to Cloud" },
  { action: "compacting", label: "Compacting context…" },
  { action: "waiting", label: "Waiting for your answer" },
  { action: "working", label: "Working…" },
  { action: "paused", label: "Stopped" },
  { action: "error", label: "Command failed" },
  { action: "success", label: "Work complete" },
];

export function Actions() {
  const [selected, setSelected] = useState(ACTIVITIES[0]!);
  const active = !["paused", "error", "success"].includes(selected.action);
  return (
    <main className="mx-auto w-full max-w-5xl space-y-8 p-5 sm:p-10">
      <header className="space-y-2">
        <h1 className="text-2xl font-semibold">Agent activity</h1>
        <p className="max-w-prose text-base text-muted-foreground">
          The same characters from pricing, with actions that follow the work.
          This is an interactive component preview.
        </p>
      </header>
      <section
        className="flex min-h-20 flex-wrap items-center gap-4 rounded-xl bg-card p-4"
        aria-label="Selected activity"
      >
        <div className="flex gap-3">
          {(["cyan", "coral", "orange", "violet"] as const).map((color) => (
            <AgentMascot
              key={color}
              color={color}
              action={selected.action}
              animate={active}
              size="clamp(20px, 5.5vw, 34px)"
            />
          ))}
        </div>
        <p role="status" className="text-[1rem] font-medium">
          {selected.label}
        </p>
      </section>
      <div className="flex flex-wrap gap-2" aria-label="Choose an activity">
        {ACTIVITIES.map((activity) => (
          <Button
            key={activity.action}
            type="button"
            variant={
              selected.action === activity.action ? "neutral" : "outline"
            }
            aria-pressed={selected.action === activity.action}
            onClick={() => setSelected(activity)}
            className="min-h-11 text-base focus-visible:ring-foreground"
          >
            {activity.label}
          </Button>
        ))}
      </div>
      <section className="space-y-4" aria-label="In the conversation">
        <h2 className="text-lg font-semibold">In the conversation</h2>
        <p className="text-base text-muted-foreground">
          Your provider’s activity text stays visible beside the character.
        </p>
        {active ? (
          <TimelineWorkingIndicator
            action={selected.action}
            label={selected.label}
            identity="preview-thread"
          />
        ) : (
          <p className="flex items-center gap-2 text-[1rem]">
            <AgentMascot
              identity="preview-thread"
              action={selected.action}
              size={28}
            />
            {selected.label}
          </p>
        )}
        <CloudQuotaRecoveryNotice
          threadId="preview-thread"
          recovery={{
            state: "pending",
            issue: "Switching to another connected Codex account.",
          }}
        />
      </section>
      <section className="space-y-4" aria-label="All activity poses">
        <h2 className="text-lg font-semibold">All activity poses</h2>
        <div className="grid grid-cols-1 gap-x-6 gap-y-3 sm:grid-cols-2 lg:grid-cols-3">
          {ACTIVITIES.map((activity) => (
            <div
              key={activity.action}
              className="flex min-w-0 items-center gap-3"
            >
              <AgentMascot
                action={activity.action}
                animate={
                  !["paused", "error", "success"].includes(activity.action)
                }
                size={28}
              />
              <span className="text-[1rem]">{activity.label}</span>
            </div>
          ))}
        </div>
      </section>
      <section className="space-y-4" aria-label="Navigation and billing">
        <h2 className="text-lg font-semibold">Navigation and billing</h2>
        <div className="flex flex-wrap items-center gap-4">
          <SegmentDockLogo full />
          <span className="flex items-center gap-2">
            <Icon name="Laptop" className="size-5" />
            Local
          </span>
          <span className="flex items-center gap-2">
            <Icon name="Cloud" className="size-5 text-primary" />
            Cloud
          </span>
        </div>
        <CloudUsageLimitNotice threadId="preview-thread" issue="usage" />
      </section>
    </main>
  );
}

export function TransferNotices() {
  return (
    <main className="mx-auto w-full max-w-3xl space-y-6 p-4 sm:p-8">
      <h1 className="text-2xl font-semibold">Transfer and recovery notices</h1>
      <p className="text-base text-muted-foreground">
        Real app components at their displayed size.
      </p>
      <TeleportLocalNotice threadId="preview-thread" step="downloading" />
      <TeleportNotice
        thread={makeThread({
          id: "preview-thread",
          teleport: {
            id: "preview-transfer",
            owner: "preview-thread",
            phase: "uploading",
            completed: 24,
            total: 120,
            cloudStarted: true,
          },
        })}
      />
      <ProjectCopyNotice
        thread={makeThread({
          id: "preview-thread",
          projectCopy: {
            phase: "uploading",
            completed: 32_000_000,
            total: 128_000_000,
            secondsLeft: 70,
          },
        })}
      />
      <ProjectCopyNotice
        thread={makeThread({
          id: "preview-error",
          projectCopy: {
            phase: "error",
            completed: 0,
            total: 128_000_000,
            error: "Connection interrupted",
          },
        })}
      />
      <TimelineStatusIndicator
        className="text-[1rem]"
        label={
          <span className="flex items-center gap-3">
            <AgentMascot
              identity="preview-thread"
              action="waiting"
              animate
              size={22}
            />
            <span className="min-w-0 break-words">
              Waiting for your computer to reconnect
            </span>
          </span>
        }
      />
    </main>
  );
}

export function CloudAccess() {
  return (
    <main className="mx-auto max-w-3xl space-y-5 p-6">
      <h1 className="text-2xl font-semibold">Cloud access</h1>
      {(["setup", "usage", "capacity", "recovery", "unavailable"] as const).map((issue) => (
        <CloudUsageLimitNotice key={issue} threadId={`preview-${issue}`} issue={issue} />
      ))}
    </main>
  );
}
