import { useState, type CSSProperties, type ReactNode } from "react";
import { DropdownMenu, DropdownMenuCheckboxItem, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@cloudroom/shared-ui/dropdown-menu";
import { Icon } from "@cloudroom/shared-ui/icon";
import { appToast } from "@/components/ui/app-toast";
import { SettingsSection } from "@/components/ui/settings-section.js";
import { useImportSessions, useNativeSessions } from "@/hooks/queries/cloudroom-queries";
import { useSystemProviders } from "@/hooks/queries/system-queries";
import { useHostDaemon } from "@/hooks/useHostDaemon";
import { getProviderIconInfo, getProviderIconTintStyle } from "@/lib/provider-icon";

export const DAY_MS = 86_400_000;
const APPS = [["claude-code", "Claude Code"], ["codex", "Codex"], ["pi", "Pi"], ["acp-hermes-agent", "Hermes"]] as const;
export const RANGES = [["last 7 days", 7], ["last 30 days", 30], ["all time", null]] as const;
export const PALETTE = {
  "--ic-ink": "var(--ob-ink, var(--foreground))",
  "--ic-card": "var(--ob-card, var(--card))",
  "--ic-muted": "var(--ob-muted, var(--muted-foreground))",
  "--ic-lime": "var(--ob-lime, var(--primary))",
  "--ic-bg": "var(--ob-bg, var(--background))",
} as CSSProperties;
export const CARD = "border-[1.5px] border-(--ic-ink) bg-(--ic-card) px-6 py-5 text-(--ic-ink) shadow-[6px_6px_0_var(--ic-lime)]";
export const BUTTON = "inline-flex h-[46px] items-center justify-center gap-2 bg-(--ic-ink) px-6 text-[15px] font-semibold whitespace-nowrap text-(--ic-bg) transition-opacity hover:opacity-90 disabled:opacity-40";
const CHIP = "mx-0.5 my-1 inline-flex items-center gap-2 border-[1.5px] border-(--ic-ink) bg-(--ic-card) px-3 py-0.5 align-middle font-semibold whitespace-nowrap shadow-[inset_0_-5px_0_var(--ic-lime)] hover:bg-(--ic-bg)";

type Harness = (typeof APPS)[number][0];

function AppLogo({ id }: { id: Harness }) {
  const provider = useSystemProviders().data?.find((entry) => entry.id === id);
  const Logo = getProviderIconInfo("agent", id, provider ?? null).icon;
  return <span className="flex shrink-0" style={provider && getProviderIconTintStyle(provider)}><Logo className="size-5" /></span>;
}

export function Chip({ children, menu }: { children: ReactNode; menu: ReactNode }) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <button type="button" className={CHIP}>
          {children}
          <Icon name="ChevronDown" className="size-3.5" aria-hidden />
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start">{menu}</DropdownMenuContent>
    </DropdownMenu>
  );
}

export function ImportChats({ onDone, empty }: { onDone?: () => void; empty?: ReactNode }) {
  const sessions = useNativeSessions();
  const importSessions = useImportSessions();
  const { localHostId } = useHostDaemon();
  const [excluded, setExcluded] = useState<Set<string>>(new Set());
  const [days, setDays] = useState<number | null>(30);
  const [off, setOff] = useState<Set<Harness>>(new Set());

  if (sessions.isPending) return <p className="text-sm text-(--ic-muted)" style={PALETTE}>Looking for chats on this computer…</p>;
  if (sessions.error) return <div><p role="alert" className="text-base text-destructive">{sessions.error.message}</p><button type="button" className="min-h-11 text-base underline" onClick={() => void sessions.refetch()}>Retry finding chats</button></div>;
  const list = sessions.data.sessions;
  const apps = APPS.filter(([id]) => list.some((session) => session.harness === id));
  if (!apps.length) return empty ?? <p className="text-sm text-(--ic-muted)" style={PALETTE}>No new agent chats on this computer.</p>;

  const recent = list.filter((session) => days === null || Date.now() - session.updatedAt < days * DAY_MS);
  const picked = apps.filter(([id]) => !off.has(id));
  const eligible = recent.filter((session) => !off.has(session.harness));
  const sessionKey = (session: { harness: string; id: string }) => JSON.stringify([session.harness, session.id]);
  const chosen = eligible.filter(session => !excluded.has(sessionKey(session)));
  const sources = [...new Map(chosen.flatMap((session) => session.source ? [[`${session.source.home}\n${session.source.accountId}`, session.source] as const] : [])).values()];
  const count = (id: Harness) => recent.filter((session) => session.harness === id).length;
  const toggle = (id: Harness, on: boolean) => setOff((current) => {
    const next = new Set(current);
    if (on) next.delete(id);
    else next.add(id);
    return next;
  });
  const appMenu = apps.map(([id, name]) => (
    <DropdownMenuCheckboxItem key={id} checked={!off.has(id)} disabled={!off.has(id) && picked.length === 1} onCheckedChange={(on) => toggle(id, on === true)}>
      {name} · {count(id)} chats{id === "acp-hermes-agent" && " · text only"}
    </DropdownMenuCheckboxItem>
  ));
  const rangeMenu = RANGES.map(([label, value]) => (
    <DropdownMenuItem key={label} onSelect={() => setDays(value)}>
      <Icon name="Check" className={value === days ? "size-3.5" : "size-3.5 opacity-0"} aria-hidden />
      {label[0]!.toUpperCase() + label.slice(1)}
    </DropdownMenuItem>
  ));
  const start = () => {
    if (!localHostId) return appToast.error("This computer is not connected yet. Try again in a moment.");
    importSessions.mutate({ hostId: localHostId, sessions: chosen.map(({ harness, id }) => ({ harness, id })) }, {
      onSuccess: ({ imported, skipped }) => {
        appToast.success(`Imported ${imported.length} chat${imported.length === 1 ? "" : "s"}`);
        if (skipped.length) appToast.error(`${skipped.length} skipped. First reason: ${skipped[0]!.reason}`);
        onDone?.();
      },
      onError: (error) => appToast.error(error.message),
    });
  };

  return (
    <div style={PALETTE} className={CARD}>
      <p className="text-[21px] leading-[1.85] font-medium">
        Import my{" "}
        {picked.map(([id, name], index) => (
          <span key={id}>
            {index > 0 && (index === picked.length - 1 ? " and " : ", ")}
            <Chip menu={appMenu}><AppLogo id={id} />{name}</Chip>
          </span>
        ))}{" "}
        chats
        <br />
        from the <Chip menu={rangeMenu}>{RANGES.find(([, value]) => value === days)![0]}</Chip>
      </p>
      <details className="mt-4 text-base">
        <summary className="min-h-11 cursor-pointer py-3">
          Choose chats · {chosen.length} selected
        </summary>
        <div className="flex flex-wrap gap-4 py-3">
          <button
            type="button"
            className="min-h-11 underline"
            disabled={importSessions.isPending}
            onClick={() => setExcluded(new Set())}
          >
            Select all shown
          </button>
          <button
            type="button"
            className="min-h-11 underline"
            disabled={importSessions.isPending}
            onClick={() => setExcluded(new Set(eligible.map(sessionKey)))}
          >
            Clear selection
          </button>
          <button
            type="button"
            className="min-h-11 underline"
            disabled={sessions.isFetching || importSessions.isPending}
            onClick={() => void sessions.refetch()}
          >
            Refresh chats
          </button>
        </div>
        <div className="max-h-72 overflow-y-auto divide-y divide-(--ic-muted)/30">
          {eligible.map((session) => (
            <label
              key={sessionKey(session)}
              className="flex min-h-14 items-start gap-3 py-3 text-base"
            >
              <input
                type="checkbox"
                className="mt-1 size-5 shrink-0"
                disabled={importSessions.isPending}
                checked={!excluded.has(sessionKey(session))}
                onChange={(event) =>
                  setExcluded((current) => {
                    const next = new Set(current);
                    if (event.target.checked) next.delete(sessionKey(session));
                    else next.add(sessionKey(session));
                    return next;
                  })
                }
              />
              <span className="min-w-0 break-words">
                <strong className="block">
                  {session.title || "Untitled chat"}
                </strong>
                <span>
                  {APPS.find(([id]) => id === session.harness)?.[1]}
                  {session.source?.accountId
                    ? ` · Account ${session.source.accountId}`
                    : ""}
                </span>
              </span>
            </label>
          ))}
        </div>
        {!eligible.length && (
          <p>
            No chats in this date range.{" "}
            <button
              type="button"
              className="min-h-11 underline"
              onClick={() => setDays(null)}
            >
              Show all time
            </button>
          </p>
        )}
      </details>
      <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-2">
        <button
          type="button"
          disabled={!chosen.length || importSessions.isPending}
          onClick={start}
          className={BUTTON}
        >
          {importSessions.isPending && <Icon name="Loading" className="size-4 animate-spin" aria-hidden />}
          {importSessions.isPending ? `Importing ${chosen.length} chats…` : `Import ${chosen.length} chat${chosen.length === 1 ? "" : "s"}`}
        </button>
        <span className="text-base text-(--ic-muted)">{picked.map(([id, name]) => `${count(id)} ${name}`).join(" · ")}</span>
      </div>
      {sources.length > 0 && <div className="mt-3 text-base text-(--ic-muted)">
        <p>Codex sources · {new Set(sources.flatMap((source) => source.accountId ? [source.accountId] : [])).size} recorded accounts. Continuing an import uses your connected account settings.</p>
        {sources.map((source) => <p key={`${source.home}\n${source.accountId}`} className="break-all">{source.home} · {source.accountId ? `Account ${source.accountId}` : "Account not recorded"}</p>)}
      </div>}
      {chosen.some((session) => session.cwdAvailable === false) && <p className="mt-3 text-base text-(--ic-muted)">Chats with missing folders will open in Imported Codex chats. Their original locations stay recorded.</p>}
    </div>
  );
}

export function ImportChatsSettingsSection() {
  return (
    <SettingsSection
      title="Import chats"
      description="Bring your Claude Code, Codex, Pi, and Hermes chats over as Local threads. The agent keeps its full memory, except Hermes, which gets the messages as text. Your originals stay untouched."
    >
      <ImportChats />
    </SettingsSection>
  );
}
