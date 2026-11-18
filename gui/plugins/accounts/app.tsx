import { useCallback, useEffect, useState } from "react";
import {
  definePluginApp,
  useBbNavigate,
  useRealtime,
  useRpc,
} from "@get-bb/plugin-sdk/app";
import { Button } from "@cloudroom/shared-ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@cloudroom/shared-ui/dropdown-menu";
import { Icon } from "@cloudroom/shared-ui/icon";
import { Switch } from "@cloudroom/shared-ui/switch";
import { cn } from "@cloudroom/shared-ui/lib/utils";
import {
  ACCOUNTS_CHANGED,
  LOCAL,
  MAX_ACCOUNTS,
  type AccountView,
  type Provider,
  type accountsRpcContract,
} from "./src/contract.js";

type Rpc = ReturnType<typeof useRpc<typeof accountsRpcContract>>;

function errorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function until(timestamp: number): string {
  const minutes = Math.max(1, Math.round((timestamp - Date.now()) / 60_000));
  if (minutes < 60) return `${minutes}m`;
  const hours = Math.floor(minutes / 60);
  return hours < 24
    ? `${hours}h ${minutes % 60}m`
    : `${Math.floor(hours / 24)}d ${hours % 24}h`;
}

function windowLabel(label: string): string {
  return label
    .replace("Five-hour limit", "5h")
    .replace("Weekly limit", "7d")
    .replace("Weekly", "7d");
}

const tileClass = "flex min-w-0 flex-col gap-3 py-4 text-[1rem]";

/** The Mac's own login, before Cloudroom has its own sign-in for it. */
function TerminalTile({
  account,
  provider,
  disabled,
  onSignIn,
}: {
  account: AccountView;
  provider: Provider;
  disabled: boolean;
  onSignIn: () => void;
}) {
  return (
    <button
      type="button"
      disabled={disabled}
      onClick={onSignIn}
      aria-label={`Connect ${provider === "codex" ? "Codex" : "Claude Code"} account${account.email ? ` ${account.email}` : ""}`}
      className={cn(
        tileClass,
        "w-full flex-row items-center gap-3 text-left text-muted-foreground hover:text-foreground disabled:opacity-50",
      )}
    >
      <Icon name="Terminal" className="size-5 shrink-0" />
      <span className="min-w-0 flex-1 space-y-1">
        <span className="block break-words font-medium text-foreground">
          {account.email ??
            `Connect ${provider === "codex" ? "Codex" : "Claude Code"}`}
        </span>
        <span className="block text-[0.875rem]">
          {account.connectionState === "missing"
            ? "Sign-in needed"
            : "Connect for Local and Cloud"}
        </span>
      </span>
      <span className="shrink-0 underline underline-offset-4">Connect</span>
    </button>
  );
}

function AccountTile({
  account,
  index,
  disabled,
  onUse,
  onRename,
  onRemove,
}: {
  account: AccountView;
  index: number;
  disabled: boolean;
  onUse: () => void;
  onRename: (name: string) => void;
  onRemove: () => void;
}) {
  const [editing, setEditing] = useState(false);
  const local = account.id === LOCAL;
  const connectionState = account.connectionState ?? "unknown";
  const fallback =
    account.email ?? (local ? "This computer" : `Account ${index + 1}`);
  const name = account.name ?? fallback;
  const detail = [
    account.automatic
      ? local
        ? "Terminal login"
        : "Available to agents"
      : null,
    local && account.email ? "This computer" : null,
    account.name ? account.email : null,
    account.plan,
  ]
    .filter(Boolean)
    .join(" · ");
  const status =
    connectionState === "missing"
      ? "Sign-in needed"
      : connectionState === "unknown"
        ? "Connection could not be checked"
        : account.limitedUntil
          ? `Limit hit · resets in ${until(account.limitedUntil)}`
          : account.error;
  const bonusExpiry = Math.min(
    ...(account.resetCredits?.credits ?? []).flatMap((credit) =>
      credit.isSupportedByPlan &&
      credit.status === "available" &&
      credit.resetType === "codexRateLimits" &&
      credit.expiresAt !== null
        ? [credit.expiresAt]
        : [],
    ),
  );
  return (
    <div className={tileClass} role="group" aria-label={`${name} account`}>
      <div className="flex min-h-7 flex-wrap items-center justify-between gap-2">
        {editing ? (
          <input
            autoFocus
            aria-label="Account name"
            defaultValue={account.name ?? ""}
            placeholder={fallback}
            maxLength={60}
            className="min-w-0 flex-1 basis-48 rounded border border-border bg-transparent px-1.5 py-0.5 text-sm text-foreground outline-none focus:border-foreground/50"
            onKeyDown={(event) => {
              if (event.key === "Escape")
                event.currentTarget.value = account.name ?? "";
              if (event.key === "Enter" || event.key === "Escape")
                event.currentTarget.blur();
            }}
            onBlur={(event) => {
              setEditing(false);
              if (event.currentTarget.value.trim() !== (account.name ?? ""))
                onRename(event.currentTarget.value);
            }}
          />
        ) : (
          <div
            className="min-w-0 flex-1 basis-48 break-words font-medium text-foreground"
            title={name}
          >
            {name}
          </div>
        )}
        <div className="ml-auto flex shrink-0 items-center gap-2">
          {account.inUse ? (
            <span className="flex items-center gap-1.5 text-[0.875rem] text-muted-foreground">
              <Icon name="Check" className="size-4 text-success" /> Default
            </span>
          ) : (
            <Button
              variant="outline"
              size="sm"
              className="min-h-11 text-[0.875rem]"
              disabled={disabled}
              onClick={onUse}
            >
              Set default
            </Button>
          )}
          {local ? null : (
            <DropdownMenu modal={false}>
              <DropdownMenuTrigger asChild>
                <Button
                  variant="ghost"
                  size="icon"
                  className="size-11 shrink-0 text-muted-foreground"
                  aria-label={`Actions for ${name}`}
                  disabled={disabled}
                >
                  <Icon name="MoreHorizontal" />
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent
                align="end"
                // Keep focus on the rename field instead of the menu button.
                onCloseAutoFocus={(event) => event.preventDefault()}
              >
                <DropdownMenuItem onSelect={() => setEditing(true)}>
                  <Icon name="Edit" /> Rename
                </DropdownMenuItem>
                <DropdownMenuItem
                  onSelect={onRemove}
                  className="text-destructive-text focus:text-destructive-text"
                >
                  <Icon name="Trash2" /> Remove
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          )}
        </div>
      </div>
      <div
        className="break-words text-[0.875rem] text-subtle-foreground"
        title={detail}
      >
        {detail}
      </div>
      {status ? (
        <div
          role="status"
          className="break-words text-[0.875rem] text-warning-text"
        >
          {status}
        </div>
      ) : null}
      <div className="space-y-2 empty:hidden">
        {!local && account.resetCredits ? (
          <p className="text-[0.875rem] text-foreground">
            {account.resetCredits
              ? `${account.resetCredits.availableCount} bonus reset${account.resetCredits.availableCount === 1 ? "" : "s"}`
              : "Bonus resets unavailable"}
            {Number.isFinite(bonusExpiry)
              ? ` · expires ${new Date(bonusExpiry).toLocaleString([], { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" })}`
              : account.resetCredits && account.resetCredits.availableCount > 0
                ? " · expiry unavailable"
                : ""}
          </p>
        ) : null}
        {account.windows.slice(0, 2).map((window) => {
          const remaining = Math.max(
            0,
            Math.min(100, 100 - window.usedPercent),
          );
          return (
            <div
              key={window.label}
              className="space-y-1 text-[0.875rem] tabular-nums text-subtle-foreground"
            >
              <div className="flex items-center gap-2">
                <span className="w-5">{windowLabel(window.label)}</span>
                <span
                  className="h-[3px] flex-1 bg-border"
                  role="progressbar"
                  aria-label={`${window.label} remaining allowance`}
                  aria-valuenow={remaining}
                  aria-valuemin={0}
                  aria-valuemax={100}
                >
                  <span
                    className="block h-full bg-primary"
                    style={{ width: `${remaining}%` }}
                  />
                </span>
                <span className="w-20 shrink-0 whitespace-nowrap text-right">
                  {Math.round(remaining)}% left
                </span>
              </div>
              {window.resetsAt !== null ? (
                <p title={new Date(window.resetsAt).toLocaleString()}>
                  {window.resetsAt > Date.now()
                    ? `Resets in ${until(window.resetsAt)}`
                    : "Reset reached · refresh usage"}{" "}
                  ·{" "}
                  {new Date(window.resetsAt).toLocaleString([], {
                    month: "short",
                    day: "numeric",
                    hour: "numeric",
                    minute: "2-digit",
                  })}
                </p>
              ) : null}
            </div>
          );
        })}
        {!local && account.windows.length === 0 ? (
          <p className="text-[0.875rem] text-subtle-foreground">
            Usage unavailable
          </p>
        ) : null}
      </div>
    </div>
  );
}

function SignInRow({
  provider,
  mac,
  rpc,
  close,
}: {
  provider: Provider;
  mac: boolean;
  rpc: Rpc;
  close: () => void;
}) {
  const navigate = useBbNavigate();
  const [step, setStep] = useState<{
    sessionId: string;
    url: string;
    userCode: string | null;
  } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    let cancelled = false;
    const start =
      provider === "claude-code"
        ? rpc.call("claude.start", mac ? { mac } : null).then((started) => ({
            sessionId: started.sessionId,
            url: started.authorizeUrl,
            userCode: null,
          }))
        : rpc.call("codex.start", null).then((started) => ({
            sessionId: started.sessionId,
            url: started.verificationUri,
            userCode: started.userCode,
          }));
    start.then(
      (next) => {
        if (cancelled) return;
        setStep(next);
        navigate.openUrl(next.url);
      },
      (cause: unknown) => !cancelled && setError(errorText(cause)),
    );
    return () => {
      cancelled = true;
    };
  }, [provider, mac, rpc]);

  useEffect(() => {
    if (step === null || error !== null) return;
    const timer = window.setInterval(() => {
      void rpc
        .call(provider === "codex" ? "codex.poll" : "claude.poll", {
          sessionId: step.sessionId,
        })
        .then((result) => {
          if (result.status === "complete") close();
          if (result.status === "error") setError(result.message);
        })
        .catch((cause) => setError(errorText(cause)));
    }, 3_000);
    return () => window.clearInterval(timer);
  }, [provider, step, error, rpc, close]);

  const copy = () => {
    if (!step) return;
    void navigator.clipboard.writeText(step.url).then(() => {
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1_500);
    });
  };

  return (
    <div className="flex items-center gap-3 py-2.5 text-sm">
      {error ? (
        <Icon
          name="AlertCircle"
          className="size-4 shrink-0 text-destructive-text"
        />
      ) : (
        <Icon
          name="Spinner"
          className="size-4 shrink-0 animate-spin text-primary"
        />
      )}
      <div className="min-w-0 flex-1 truncate text-muted-foreground">
        {error ? (
          <span className="text-destructive-text" title={error}>
            {error}
          </span>
        ) : step === null ? (
          "Starting sign-in…"
        ) : (
          <>
            {step.userCode ? (
              <>
                Enter code{" "}
                <span className="font-mono text-foreground">
                  {step.userCode}
                </span>
              </>
            ) : (
              "Waiting for sign-in"
            )}
            {" · "}
            <button
              type="button"
              onClick={copy}
              className="text-primary-text hover:underline"
            >
              {copied ? "Copied" : "Copy link"}
            </button>
          </>
        )}
      </div>
      <Button
        variant="ghost"
        size="icon"
        className="size-7 text-muted-foreground"
        aria-label="Cancel"
        onClick={close}
      >
        <Icon name="X" />
      </Button>
    </div>
  );
}

export function AccountsList({
  provider,
  accounts,
  disabled = false,
  onConnect,
  onUse,
  onRename,
  onRemove,
}: {
  provider: Provider;
  accounts: AccountView[];
  disabled?: boolean;
  onConnect: (account: AccountView) => void;
  onUse: (id: string) => void;
  onRename: (id: string, name: string) => void;
  onRemove: (id: string) => void;
}) {
  return (
    <div className="divide-y divide-border">
      {[...accounts]
        .sort((a, b) => Number(a.needsSignIn) - Number(b.needsSignIn))
        .map((account, index) =>
          account.needsSignIn ? (
            <TerminalTile
              key={account.id}
              account={account}
              provider={provider}
              disabled={disabled}
              onSignIn={() => onConnect(account)}
            />
          ) : (
            <AccountTile
              key={account.id}
              account={account}
              index={index}
              disabled={disabled}
              onUse={() => onUse(account.id)}
              onRename={(name) => onRename(account.id, name)}
              onRemove={() => onRemove(account.id)}
            />
          ),
        )}
    </div>
  );
}

export function AccountsSection({ provider }: { provider: Provider }) {
  const rpc = useRpc<typeof accountsRpcContract>();
  const [accounts, setAccounts] = useState<AccountView[] | null>(null);
  const [adding, setAdding] = useState<"new" | "mac" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const [, setMinute] = useState(0);
  const load = useCallback(async () => {
    try {
      setAccounts(await rpc.call("accounts.list", { provider }));
    } catch (cause) {
      setError(errorText(cause));
    }
  }, [provider, rpc]);
  useEffect(() => {
    void load();
  }, [load]);
  useRealtime(ACCOUNTS_CHANGED, load);
  useEffect(() => {
    const timer = window.setInterval(() => {
      if (!document.hidden) setMinute((value) => value + 1);
    }, 60_000);
    return () => window.clearInterval(timer);
  }, []);

  const run = async (work: () => Promise<unknown>) => {
    setError(null);
    setPending(true);
    try {
      await work();
    } catch (cause) {
      setError(errorText(cause));
    }
    await load();
    setPending(false);
  };

  const count = accounts?.filter((account) => account.id !== LOCAL).length ?? 0;
  return (
    <section className="space-y-3">
      <div className="flex items-center justify-between gap-4">
        <h2 className="text-[1rem] font-semibold text-foreground">Accounts</h2>
        <Button
          variant="outline"
          size="sm"
          className="min-h-11 text-[0.875rem]"
          disabled={
            adding !== null ||
            pending ||
            accounts === null ||
            count >= MAX_ACCOUNTS
          }
          onClick={() => setAdding("new")}
        >
          <Icon name="Plus" /> Add account
        </Button>
      </div>
      <p className="text-[1rem] text-muted-foreground">
        Connect multiple accounts and choose the default. Your provider login is
        separate from your SegmentDock account.
      </p>
      {provider === "codex" ? (
        <div className="flex items-start justify-between gap-4 py-2 text-[1rem] text-foreground">
          <div>
            <p>Choose accounts automatically</p>
            <p className="mt-1 text-[0.875rem] text-muted-foreground">
              New agents use bonus resets expiring soonest, then the most
              remaining allowance. Existing agents keep their account.
            </p>
          </div>
          <Switch
            aria-label="Choose accounts automatically"
            checked={accounts?.some((account) => account.automatic) ?? false}
            disabled={accounts === null || pending}
            onCheckedChange={(enabled) =>
              void run(() => rpc.call("codex.automatic", { enabled }))
            }
          />
        </div>
      ) : null}
      {accounts === null ? (
        <p role="status" className="py-2.5 text-[1rem] text-muted-foreground">
          {error
            ? "Accounts could not be loaded"
            : "Checking connected accounts…"}
        </p>
      ) : (
        <AccountsList
          provider={provider}
          accounts={accounts}
          disabled={pending || adding !== null}
          onConnect={(account) =>
            setAdding(account.connectionState === "connected" ? "mac" : "new")
          }
          onUse={(id) =>
            void run(() => rpc.call("accounts.use", { provider, id }))
          }
          onRename={(id, name) =>
            void run(() => rpc.call("accounts.rename", { provider, id, name }))
          }
          onRemove={(id) =>
            void run(() => rpc.call("accounts.remove", { provider, id }))
          }
        />
      )}
      {adding ? (
        <div className="rounded-lg border border-dashed border-border px-3.5">
          <SignInRow
            provider={provider}
            mac={adding === "mac"}
            rpc={rpc}
            close={() => {
              setAdding(null);
              load();
            }}
          />
        </div>
      ) : null}
      <p className="text-[0.875rem] text-subtle-foreground">
        {provider === "codex"
          ? "After adding an account, choose Set default to use it for new chats. Existing chats keep their account. Choosing a default turns automatic selection off."
          : "Local chats use your default account. Cloud uses it once it is connected for Cloud."}
      </p>
      {error ? (
        <div
          role="alert"
          className="flex flex-wrap items-center gap-3 text-[1rem] text-destructive-text"
        >
          <span>{error}</span>
          <Button
            variant="outline"
            size="sm"
            disabled={pending}
            onClick={() => {
              setError(null);
              load();
            }}
          >
            Retry
          </Button>
        </div>
      ) : null}
    </section>
  );
}

export default definePluginApp((app) => {
  app.slots.settingsSection({
    id: "claude-code",
    component: () => <AccountsSection provider="claude-code" />,
  });
  app.slots.settingsSection({
    id: "codex",
    component: () => <AccountsSection provider="codex" />,
  });
});
