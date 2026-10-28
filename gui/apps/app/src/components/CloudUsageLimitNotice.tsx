import { Button } from "@cloudroom/shared-ui/button";
import { Icon } from "@cloudroom/shared-ui/icon";
import { PromptStackCard } from "@/components/promptbox/banner/PromptStackCard";
import { AgentMascot } from "@/components/agent/AgentMascot";
import { openUrlInExternalBrowser } from "@/lib/url-open-routing";

const CLOUD_ACCESS_NOTICES = {
  usage: { title: "You hit your plan’s cloud usage limit.", action: "Top up your usage", path: "/billing" },
  setup: { title: "Cloud access isn’t enabled for this account.", action: "View cloud access", path: "/billing" },
  capacity: { title: "Your available cloud sessions are in use.", action: "Manage cloud sessions", path: "/agents" },
  recovery: { title: "A cloud session needs attention.", action: "Open cloud dashboard", path: "/agents" },
  unavailable: { title: "Cloud access couldn’t be verified.", action: "Check cloud connection", path: "/agents" },
};

export function CloudUsageLimitNotice({ threadId, issue = "unavailable" }: { threadId: string; issue?: keyof typeof CLOUD_ACCESS_NOTICES }) {
  const notice = CLOUD_ACCESS_NOTICES[issue];
  return (
    <PromptStackCard
      ariaLabel="Cloud access"
      className="space-y-3 p-4 text-sm"
    >
      <p className="flex items-center gap-3 font-medium">
        <AgentMascot identity={threadId} action="paused" size={22} />
        {notice.title}
      </p>
      <p className="text-muted-foreground">
        Your messages are saved, and Local threads still work.
      </p>
      <Button
        type="button"
        variant="neutral"
        className="min-h-11 text-[1rem]"
        onClick={() =>
          openUrlInExternalBrowser("https://segmentdock.com" + notice.path)
        }
      >
        {notice.action} <Icon name="ArrowRight" aria-hidden />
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
