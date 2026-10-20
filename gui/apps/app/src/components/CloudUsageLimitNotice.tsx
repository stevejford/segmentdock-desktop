import { Button } from "@cloudroom/shared-ui/button";
import { Icon } from "@cloudroom/shared-ui/icon";
import { PromptStackCard } from "@/components/promptbox/banner/PromptStackCard";
import { AgentMascot } from "@/components/agent/AgentMascot";
import { openUrlInExternalBrowser } from "@/lib/url-open-routing";

export function CloudUsageLimitNotice({ threadId }: { threadId: string }) {
  return (
    <PromptStackCard
      ariaLabel="Cloud usage limit"
      className="space-y-3 p-4 text-sm"
    >
      <p className="flex items-center gap-3 font-medium">
        <AgentMascot identity={threadId} action="paused" size={22} />
        You hit your plan's cloud limit.
      </p>
      <p className="text-muted-foreground">
        Your messages are saved, and Local threads still work.
      </p>
      <Button
        type="button"
        variant="neutral"
        className="min-h-11 text-[1rem]"
        onClick={() =>
          openUrlInExternalBrowser("https://segmentdock.com/billing")
        }
      >
        Top up your usage <Icon name="ArrowRight" aria-hidden />
      </Button>
    </PromptStackCard>
  );
}

export function CloudDiskFullNotice({ threadId }: { threadId: string }) {
  return (
    <PromptStackCard
      ariaLabel="Cloud disk full"
      className="space-y-3 p-4 text-sm"
    >
      <p className="flex items-center gap-3 font-medium">
        <AgentMascot identity={threadId} action="paused" size={22} />
        This cloud sandbox is out of disk space.
      </p>
      <p className="text-muted-foreground">
        Open billing to review your cloud storage allowance.
      </p>
      <Button
        type="button"
        variant="neutral"
        className="min-h-11 text-[1rem]"
        onClick={() =>
          openUrlInExternalBrowser("https://segmentdock.com/billing")
        }
      >
        Manage cloud storage <Icon name="ArrowRight" aria-hidden />
      </Button>
    </PromptStackCard>
  );
}
