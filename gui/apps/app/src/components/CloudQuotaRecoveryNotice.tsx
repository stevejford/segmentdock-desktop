import type { CloudQuotaRecovery } from "@cloudroom/domain";
import { PromptStackCard } from "@/components/promptbox/banner/PromptStackCard";

export function CloudQuotaRecoveryNotice({
  recovery,
}: {
  recovery: CloudQuotaRecovery;
}) {
  return (
    <PromptStackCard
      ariaLabel="Codex account recovery"
      className="space-y-2 p-3 text-xs"
    >
      <div role="status">
        <p className="text-sm font-medium">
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
