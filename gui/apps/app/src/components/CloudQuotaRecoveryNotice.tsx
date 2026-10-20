import type { CloudQuotaRecovery } from "@cloudroom/domain";
import { PromptStackCard } from "@/components/promptbox/banner/PromptStackCard";
import { AgentMascot } from "@/components/agent/AgentMascot";

export function CloudQuotaRecoveryNotice({
  recovery,
  threadId,
}: {
  recovery: CloudQuotaRecovery;
  threadId: string;
}) {
  return (
    <PromptStackCard
      ariaLabel="Codex account recovery"
      className="space-y-2 p-3 text-sm"
    >
      <div role="status">
        <p className="flex items-center gap-3 text-[1rem] font-medium">
          <AgentMascot
            identity={threadId}
            action={
              recovery.state === "continued"
                ? "success"
                : recovery.state === "cancelled"
                  ? "paused"
                  : "transferring"
            }
            animate={recovery.state === "pending"}
            size={22}
          />
          {recovery.state === "continued"
            ? "Codex account switched"
            : recovery.state === "cancelled"
              ? "Account switch cancelled"
              : "Codex account recovery"}
        </p>
        <p className="whitespace-pre-wrap break-words text-muted-foreground">
          {recovery.issue}
        </p>
      </div>
    </PromptStackCard>
  );
}
