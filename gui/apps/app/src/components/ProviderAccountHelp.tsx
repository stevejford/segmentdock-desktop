import { useId, useState, type ReactNode } from "react";
import { PersistentResponsiveDrawerShell } from "@cloudroom/shared-ui/responsive-overlay";
import { openUrlInExternalBrowser } from "@/lib/url-open-routing";
import { appToast } from "@/components/ui/app-toast";
import { Button } from "@cloudroom/shared-ui/button";

export const PROVIDER_ACCOUNT_PAGES: Record<
  string,
  { name: string; signup: string; upgrade?: string; multipleAccounts?: boolean }
> = {
  codex: {
    name: "ChatGPT",
    multipleAccounts: true,
    signup: "https://chatgpt.com/auth/login",
    upgrade:
      "https://chatgpt.com/?default_tab=personal&highlight_plan=plus#pricing",
  },
  "claude-code": {
    name: "Claude",
    multipleAccounts: true,
    signup: "https://claude.ai/login",
    upgrade: "https://claude.ai/upgrade",
  },
  "acp-cursor": { name: "Cursor", signup: "https://cursor.com/dashboard" },
};

export function ProviderAccountHelp({
  providerId,
  onCheck,
  icon,
}: {
  providerId: string;
  onCheck?: () => Promise<unknown>;
  icon?: ReactNode;
}) {
  const account = PROVIDER_ACCOUNT_PAGES[providerId];
  const [open, setOpen] = useState(false);
  const [opened, setOpened] = useState(false);
  const [destination, setDestination] = useState<string | null>(null);
  const [checking, setChecking] = useState(false);
  const titleId = useId();
  if (!account) return null;
  const openPage = async (url: string) => {
    setOpened(true);
    setDestination(url);
    try {
      await openUrlInExternalBrowser(url);
    } catch (error) {
      appToast.error(
        error instanceof Error
          ? error.message
          : "Could not open the account page. Try again.",
      );
    }
  };
  return (
    <>
      <Button
        type="button"
        variant="ghost"
        size="sm"
        className="h-8 px-0 text-inherit font-normal text-muted-foreground hover:bg-transparent hover:text-foreground"
        onClick={() => {
          setOpened(false);
          setOpen(true);
        }}
      >
        Account help
      </Button>
      <PersistentResponsiveDrawerShell
        open={open}
        onOpenChange={setOpen}
        labelledBy={titleId}
        contentClassName="inset-0 m-auto h-fit max-h-[calc(100dvh-2rem)] w-[calc(100%-2rem)] max-w-xl overflow-y-auto rounded-xl border border-border bg-background p-6 shadow-2xl data-[state=closed]:invisible [&>[data-persistent-drawer-handle]]:hidden"
      >
        {icon && (
          <div className="mb-4 flex items-center gap-3 text-lg">
            {icon}
            <span>
              {providerId === "codex"
                ? "Codex · OpenAI"
                : providerId === "claude-code"
                  ? "Claude · Anthropic"
                  : account.name}
            </span>
          </div>
        )}
        <h2 id={titleId} className="text-2xl font-semibold">
          {opened
            ? "Come back to connect"
            : `Set up your ${account.name} account`}
        </h2>
        <p className="my-4 text-base text-muted-foreground">
          {opened
            ? "Finish in your browser, then return here. Your connection is checked separately."
            : "Keep SegmentDock open. Create your account in your browser, then return to install and sign in."}
        </p>
        <div className="flex flex-wrap gap-3">
          <button
            type="button"
            className="min-h-11 rounded-md bg-primary px-4 py-3 text-base text-primary-foreground"
            onClick={() => void openPage(account.signup)}
          >
            Open {account.name}
          </button>
          {account.upgrade && (
            <button
              type="button"
              className="min-h-11 rounded-md border border-border px-4 py-3 text-base"
              onClick={() => void openPage(account.upgrade!)}
            >
              Choose a plan
            </button>
          )}
          <button
            type="button"
            disabled={checking}
            className="min-h-11 rounded-md border border-border px-4 py-3 text-base"
            onClick={async () => {
              setChecking(true);
              try {
                await onCheck?.();
                setOpen(false);
              } catch (error) {
                appToast.error(
                  error instanceof Error
                    ? error.message
                    : "Could not check your connection. Try again.",
                );
              } finally {
                setChecking(false);
              }
            }}
          >
            {checking
              ? "Checking…"
              : opened
                ? "I’m back — check connection"
                : "I already have an account"}
          </button>
          <button
            type="button"
            className="min-h-11 px-4 py-3 text-base"
            onClick={() => setOpen(false)}
          >
            Close
          </button>
        </div>
        {opened && destination && (
          <a
            className="mt-4 inline-flex min-h-11 items-center text-base underline underline-offset-4"
            href={destination}
            target="_blank"
            rel="noopener noreferrer"
          >
            Browser didn’t open? Open account page
          </a>
        )}
      </PersistentResponsiveDrawerShell>
    </>
  );
}
