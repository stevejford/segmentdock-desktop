import { randomUUID } from "node:crypto";
import { readFile, rename, rm, writeFile } from "node:fs/promises";
import { z } from "zod";
import type { HostDaemonContributedEnvEntry } from "@cloudroom/host-daemon-contract";

const CLIENT_ID = "app_EMoamEEZ73f0CkXaXp7hrann";
const AUTH = "https://auth.openai.com";
const USAGE_URL = "https://chatgpt.com/backend-api/wham/usage";
const RESET_CREDITS_URL = "https://chatgpt.com/backend-api/wham/rate-limit-reset-credits";
const SIGN_IN_MS = 10 * 60_000;
const USAGE_MS = 5 * 60_000;
// The website renews a token once it has 5 of its 10 days left, so 4 days left means a renewal was missed.
const TOKEN_MARGIN_MS = 4 * 86_400_000;

const remoteSchema = z.object({
  selected: z.string().nullable(),
  automatic: z.boolean().default(false),
  accounts: z.array(z.object({
    id: z.string(), name: z.string().nullable(), email: z.string().nullable(), plan: z.string().nullable(),
    accountId: z.string().nullable(), error: z.string().nullable(), accessToken: z.string().min(1), expiresAt: z.number().nullable(),
  })),
});
type Remote = z.infer<typeof remoteSchema>;
type Cached = Remote & { userId: string; at: number };
type Window = { label: string; usedPercent: number; resetsAt: number | null };
const usageWindowSchema = z.object({ used_percent: z.number().min(0).max(100), reset_at: z.number().nullish(), limit_window_seconds: z.number().nullish() }).nullish();
const usageSchema = z.object({ plan_type: z.string().nullish(), rate_limit: z.object({ primary_window: usageWindowSchema, secondary_window: usageWindowSchema }).nullish() });
const resetCreditsSchema = z.object({ available_count: z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER), credits: z.array(z.object({ reset_type: z.string(), status: z.string(), is_supported_by_plan: z.boolean(), granted_at: z.string().datetime({ offset: true }), expires_at: z.string().datetime({ offset: true }).nullable() })).nullable() });
type ResetCredits = { availableCount: number; credits: { resetType: "codexRateLimits" | "unknown"; status: "available" | "redeeming" | "redeemed" | "unknown"; grantedAt: number; expiresAt: number | null; isSupportedByPlan: boolean }[] | null };
const tokensSchema = z.object({ access_token: z.string().min(1), refresh_token: z.string().min(1), id_token: z.string().min(1) });

export type CodexAccountView = { id: string; name: string | null; email: string | null; plan: string | null; inUse: boolean; error: string | null; windows: Window[]; resetCredits: ResetCredits | null };
export type CodexUsageScope = { userId: string; website: string; active: () => boolean };
export type CodexAccountsRequest =
  | { action: "list" }
  | { action: "start" }
  | { action: "poll"; sessionId: string }
  | { action: "use"; id: string | null }
  | { action: "automatic"; enabled: boolean }
  | { action: "remove" | "rename" | "move"; id: string; name?: string; direction?: "up" | "down" };

const planType = (token: string): string | null => {
  try {
    const claims = JSON.parse(Buffer.from(token.split(".")[1] ?? "", "base64url").toString("utf8")) as Record<string, Record<string, unknown> | undefined>;
    const plan = claims["https://api.openai.com/auth"]?.chatgpt_plan_type;
    return typeof plan === "string" ? plan : null;
  } catch { return null; }
};
const label = (seconds: number | null | undefined, fallback: string) => seconds === 18_000 ? "Five-hour limit" : seconds === 604_800 ? "Weekly limit" : fallback;

async function postJson(url: string, body: Record<string, string>, form = false): Promise<Response> {
  return fetch(url, {
    method: "POST", redirect: "error", signal: AbortSignal.timeout(15_000),
    headers: { accept: "application/json", "content-type": form ? "application/x-www-form-urlencoded" : "application/json" },
    body: form ? new URLSearchParams(body).toString() : JSON.stringify(body),
  });
}

const failoverSchema = z.object({
  from: z.string(),
  to: z.string().nullable(),
  label: z.string().nullable(),
  at: z.number(),
  settled: z.boolean().default(false),
});
const affinitySchema = z.object({
  userId: z.string(),
  threads: z.record(z.string(), z.string().nullable()),
  failovers: z.record(z.string(), failoverSchema).default({}),
});
export type CodexQuotaSwitch = z.infer<typeof failoverSchema>;

/** Codex accounts live on the website, which alone renews them (ADR 0195). This Mac signs new ones in with OpenAI's
 *  device code, hands their tokens to the website, and keeps only access tokens, in a 0600 file so Local threads keep
 *  working while the website is unreachable. They never reach the renderer. */
export class CodexAccounts {
  private cached: Cached | null | undefined;
  private loading: Promise<Cached | null> | null = null;
  private readonly usage = new Map<
    string,
    {
      windows: Window[];
      error: string | null;
      resetCredits: ResetCredits | null;
      at: number;
    }
  >();
  private readonly signIns = new Map<
    string,
    { authId: string; userCode: string; expiresAt: number }
  >();

  private affinity: z.infer<typeof affinitySchema> | undefined;
  private assigning: Promise<unknown> = Promise.resolve();

  constructor(
    private readonly call: (body: Record<string, unknown>, scope?: CodexUsageScope) => Promise<unknown>,
    private readonly user: () => Promise<string | null>,
    private readonly path: string,
  ) {}

  async environment(
    threadId: string,
    fresh = false,
  ): Promise<HostDaemonContributedEnvEntry[]> {
    const work = this.assigning.then(() =>
      this.threadEnvironment(threadId, fresh),
    );
    this.assigning = work.catch(() => {});
    return work;
  }

  private async loadAffinity(state: Cached): Promise<void> {
    if (!this.affinity || this.affinity.userId !== state.userId) {
      const saved = await readFile(`${this.path}.threads`, "utf8").catch(
        (error: NodeJS.ErrnoException) => {
          if (error.code === "ENOENT") return null;
          throw error;
        },
      );
      const parsed =
        saved === null ? null : affinitySchema.parse(JSON.parse(saved));
      this.affinity =
        parsed?.userId === state.userId
          ? parsed
          : { userId: state.userId, threads: {}, failovers: {} };
    }
  }

  private async saveAffinity(
    next: z.infer<typeof affinitySchema>,
  ): Promise<void> {
    const temp = `${this.path}.threads.${randomUUID()}.tmp`;
    await writeFile(temp, JSON.stringify(next), { mode: 0o600 });
    await rename(temp, `${this.path}.threads`);
    this.affinity = next;
  }

  private ranked(state: Cached, exclude?: string, measuredOnly = false) {
    const now = Date.now();
    const candidates = state.accounts.filter(
      (account) =>
        account.id !== exclude &&
        (!measuredOnly || account.error === null) &&
        (account.expiresAt === null || account.expiresAt > now),
    );
    const ranked = candidates
      .map((account) => {
        const measured = this.usage.get(account.id);
        const windows =
          measured &&
          !measured.error &&
          now - measured.at < USAGE_MS &&
          measured.windows.length &&
          measured.windows.every(
            (window) => window.resetsAt === null || window.resetsAt > now,
          )
            ? measured.windows
            : null;
        return {
          account,
          bonusCount: measured?.resetCredits?.availableCount ?? 0,
          bonusExpiry: measured?.resetCredits?.availableCount
            ? Math.min(
                ...(measured.resetCredits.credits ?? []).flatMap((credit) =>
                  credit.isSupportedByPlan &&
                  credit.resetType === "codexRateLimits" &&
                  credit.status === "available" &&
                  credit.expiresAt !== null &&
                  credit.expiresAt > now
                    ? [credit.expiresAt]
                    : [],
                ),
              )
            : Infinity,
          remaining: windows
            ? Math.min(...windows.map((window) => 100 - window.usedPercent))
            : null,
          resets: windows
            ? Math.min(
                ...windows.flatMap((window) =>
                  window.resetsAt === null ? [] : [window.resetsAt],
                ),
              )
            : Infinity,
          assigned: Object.values(this.affinity!.threads).filter(
            (value) => value === account.id,
          ).length,
        };
      })
      .filter(
        (candidate) =>
          (candidate.remaining === null && !measuredOnly) ||
          (candidate.remaining !== null && candidate.remaining > 0),
      )
      .sort(
        (a, b) =>
          Number(a.remaining === null) - Number(b.remaining === null) ||
          a.bonusExpiry - b.bonusExpiry ||
          (b.remaining ?? -1) - (a.remaining ?? -1) ||
          b.bonusCount - a.bonusCount ||
          a.resets - b.resets ||
          a.assigned - b.assigned,
      );
    return ranked;
  }

  async failover(
    threadId: string,
    requestId: string,
    canSwitch: () => boolean = () => true,
  ): Promise<CodexQuotaSwitch | null> {
    const work = this.assigning.then(async () => {
      const state = await this.load();
      if (!state || !canSwitch()) return null;
      await this.loadAffinity(state);
      const key = JSON.stringify([threadId, requestId]);
      const prior = this.affinity!.failovers[key];
      if (prior?.settled) return null;
      if (prior && prior.to !== null)
        return this.affinity!.threads[threadId] === prior.to ? prior : null;
      if (
        prior && Date.now() - prior.at < USAGE_MS && state.at <= prior.at &&
        ![...this.usage.values()].some(measured => measured.at > prior.at)
      ) return prior;
      const from = this.affinity!.threads[threadId];
      if (!from) return null;
      await Promise.all(
        state.accounts
          .filter((account) => account.id !== from)
          .map(async (account) => {
            this.usage.delete(account.id);
            await this.measure(account);
          }),
      );
      const chosen = this.ranked(state, from, true)[0]?.account;
      if (!canSwitch()) return null;
      const result = {
        from,
        to: chosen?.id ?? null,
        label: chosen?.email ?? chosen?.name ?? null,
        at: Date.now(),
        settled: false,
      };
      await this.saveAffinity({
        ...this.affinity!,
        threads: chosen
          ? { ...this.affinity!.threads, [threadId]: chosen.id }
          : this.affinity!.threads,
        failovers: { ...this.affinity!.failovers, [key]: result },
      });
      return result;
    });
    this.assigning = work.catch(() => {});
    return work;
  }

  async pendingFailovers(): Promise<{ threadId: string; requestId: string }[]> {
    const state = await this.load();
    if (!state) return [];
    await this.loadAffinity(state);
    return Object.entries(this.affinity!.failovers).flatMap(([key, intent]) => {
      if (!intent.to || intent.settled) return [];
      const ids = z.tuple([z.string(), z.string()]).parse(JSON.parse(key));
      return [{ threadId: ids[0], requestId: ids[1] }];
    });
  }

  async settleFailover(threadId: string, requestId: string): Promise<void> {
    const work = this.assigning.then(async () => {
      const state = await this.load();
      if (!state) return;
      await this.loadAffinity(state);
      const key = JSON.stringify([threadId, requestId]);
      const intent = this.affinity!.failovers[key];
      if (!intent || intent.settled) return;
      await this.saveAffinity({
        ...this.affinity!,
        failovers: {
          ...this.affinity!.failovers,
          [key]: { ...intent, settled: true },
        },
      });
    });
    this.assigning = work.catch(() => {});
    await work;
  }

  private async threadEnvironment(
    threadId: string,
    fresh: boolean,
  ): Promise<HostDaemonContributedEnvEntry[]> {
    const state = await this.load();
    if (!state) return [];
    await this.loadAffinity(state);
    let id: string | null | undefined = this.affinity!.threads[threadId];
    if (!Object.hasOwn(this.affinity!.threads, threadId)) {
      id = state.selected;
      if (fresh && state.automatic) {
        await Promise.all(
          state.accounts.map((account) => this.measure(account)),
        );
        id = this.ranked(state)[0]?.account.id;
        if (!id)
          throw new Error(
            "No Codex account has available allowance. Wait for a reset or reconnect an account.",
          );
      }
      const next = {
        ...this.affinity!,
        threads: { ...this.affinity!.threads, [threadId]: id ?? null },
      };
      await this.saveAffinity(next);
    }
    if (id === null) return [];
    const account = state.accounts.find((each) => each.id === id);
    if (!account)
      throw new Error(
        "This thread's Codex account was removed. Reconnect that account to continue.",
      );
    if (account.expiresAt !== null && account.expiresAt <= Date.now())
      throw new Error(
        "This thread's Codex account expired. Reconnect that account to continue.",
      );
    const reason = `Cloudroom Codex account ${account.email ?? account.id}`,
      source = { core: "machine-environment" as const };
    return [
      {
        name: "CLOUDROOM_CODEX_ACCESS_TOKEN",
        value: account.accessToken,
        source,
        reason,
      },
      {
        name: "CLOUDROOM_CODEX_ACCOUNT_ID",
        value: account.accountId ?? "",
        source,
        reason,
      },
      {
        name: "CLOUDROOM_CODEX_PLAN_TYPE",
        value: planType(account.accessToken) ?? "",
        source,
        reason,
      },
    ];
  }

  async catalogEnvironment(): Promise<HostDaemonContributedEnvEntry[]> {
    const state = await this.load();
    if (!state) return [];
    let id = state.selected;
    if (state.automatic && state.accounts.length) {
      await this.loadAffinity(state);
      await Promise.all(state.accounts.map(account => this.measure(account)));
      id = this.ranked(state)[0]?.account.id ?? null;
      if (!id) throw new Error("No Codex account has available allowance to load models.");
    }
    const account = state.accounts.find(each => each.id === id);
    if (!account) return [];
    if (account.expiresAt !== null && account.expiresAt <= Date.now())
      throw new Error(
        "Reconnect the selected Codex account to load its models.",
      );
    const source = { core: "machine-environment" as const };
    const reason = "Selected Codex account for model discovery";
    return [
      {
        name: "CLOUDROOM_CODEX_ACCESS_TOKEN",
        value: account.accessToken,
        source,
        reason,
      },
      {
        name: "CLOUDROOM_CODEX_ACCOUNT_ID",
        value: account.accountId ?? "",
        source,
        reason,
      },
      {
        name: "CLOUDROOM_CODEX_PLAN_TYPE",
        value: planType(account.accessToken) ?? "",
        source,
        reason,
      },
    ];
  }

  /** The selected account's email, while one is selected. */
  async selected(): Promise<string | null> {
    const state = await this.load().catch(() => null);
    if (state?.automatic && state.accounts.length) return "automatic account selection";
    const account = state?.accounts.find(each => each.id === state.selected);
    return account ? account.email ?? account.name ?? "Codex account" : null;
  }

  async request(input: CodexAccountsRequest) {
    if (input.action === "start") return this.start();
    if (input.action === "poll") return this.poll(input.sessionId);
    if (input.action === "list") return this.view(await this.load());
    const state = await this.save(input);
    return this.view(state);
  }

  async refreshUsage(scope: CodexUsageScope): Promise<void> {
    if (!scope.active() || await this.user() !== scope.userId || !scope.active()) return;
    const state = remoteSchema.parse(await this.call({ action: "list" }, scope));
    if (!scope.active() || await this.user() !== scope.userId || !scope.active()) return;
    await Promise.allSettled(state.accounts.map(account => this.measure(account, async body => {
      if (!scope.active() || await this.user() !== scope.userId || !scope.active()) return;
      await this.call(body, scope);
    })));
  }

  private async view(state: Cached | null): Promise<{ signedIn: boolean; automatic: boolean; accounts: CodexAccountView[] }> {
    if (!state) return { signedIn: false, automatic: false, accounts: [] };
    await Promise.all(state.accounts.map(account => this.measure(account)));
    return {
      signedIn: true,
      automatic: state.automatic,
      accounts: state.accounts.map(account => {
        const measured = this.usage.get(account.id);
        return {
          id: account.id, name: account.name, email: account.email, plan: account.plan, inUse: account.id === state.selected,
          error: account.error ?? measured?.error ?? null,
          resetCredits: measured?.resetCredits ?? null,
          windows: measured && !measured.error && measured.windows.every(window => window.resetsAt === null || window.resetsAt > Date.now()) ? measured.windows : [],
        };
      }),
    };
  }

  /** The website's list, at most every 10 minutes with accounts (an hour without), or sooner if a token is close to expiry. */
  private async load(force = false): Promise<Cached | null> {
    const userId = await this.user();
    if (!userId) {
      if (this.cached !== null) { this.cached = null; await rm(this.path, { force: true }).catch(() => {}); }
      return null;
    }
    if (this.cached === undefined) this.cached = await readFile(this.path, "utf8").then(text => JSON.parse(text) as Cached, () => null);
    const cached = this.cached?.userId === userId ? this.cached : null;
    const selected = cached?.accounts.find(each => each.id === cached.selected);
    const fresh = cached && Date.now() - cached.at < (cached.accounts.length ? 10 : 60) * 60_000 && (!selected?.expiresAt || selected.expiresAt - Date.now() > TOKEN_MARGIN_MS);
    if (fresh && !force) return cached;
    this.loading ??= this.remember(userId, { action: "list" }).finally(() => { this.loading = null; });
    return this.loading.catch((error: unknown) => { if (cached && !force) return cached; throw error; });
  }

  private async save(body: Record<string, unknown>): Promise<Cached> {
    const userId = await this.user();
    if (!userId) throw new Error("Sign in to Cloudroom to add Codex accounts. They work in Local and Cloud threads.");
    return this.remember(userId, body);
  }

  private async remember(userId: string, body: Record<string, unknown>): Promise<Cached> {
    const state: Cached = { ...remoteSchema.parse(await this.call(body)), userId, at: Date.now() };
    this.cached = state;
    const temp = `${this.path}.${randomUUID()}.tmp`;
    await writeFile(temp, JSON.stringify(state), { mode: 0o600 }).then(() => rename(temp, this.path)).catch(() => rm(temp, { force: true }));
    return state;
  }

  private async measure(account: Remote["accounts"][number], publish?: (body: Record<string, unknown>) => Promise<void>): Promise<void> {
    const previous = this.usage.get(account.id);
    if (previous && Date.now() - previous.at < USAGE_MS && (!publish || (!previous.error && previous.windows.every(window => window.resetsAt === null || window.resetsAt > Date.now())))) {
      if (publish) await publish({ action: "usage", id: account.id, usage: { windows: previous.windows, observedAt: previous.at, resetCredits: previous.resetCredits, resetCreditsError: previous.resetCredits === null } });
      return;
    }
    const resetCredits = fetch(RESET_CREDITS_URL, {
      redirect: "error", signal: AbortSignal.timeout(5_000),
      headers: { authorization: `Bearer ${account.accessToken}`, "chatgpt-account-id": account.accountId ?? "", originator: "cloudroom", accept: "application/json" },
    }).then(async response => {
      if (!response.ok) throw new Error();
      const value = resetCreditsSchema.parse(await response.json());
      return { availableCount: value.available_count, credits: value.credits?.map(credit => ({ resetType: credit.reset_type === "codex_rate_limits" ? "codexRateLimits" as const : "unknown" as const, status: (["available", "redeeming", "redeemed"] as const).find(status => status === credit.status) ?? "unknown" as const, grantedAt: Date.parse(credit.granted_at), expiresAt: credit.expires_at === null ? null : Date.parse(credit.expires_at), isSupportedByPlan: credit.is_supported_by_plan })) ?? null };
    }).catch(() => null);
    let measured;
    try {
      const response = await fetch(USAGE_URL, {
        redirect: "error", signal: AbortSignal.timeout(5_000),
        headers: { authorization: `Bearer ${account.accessToken}`, "chatgpt-account-id": account.accountId ?? "", originator: "cloudroom", accept: "application/json" },
      });
      if (!response.ok) throw new Error(`Codex usage failed (HTTP ${response.status}).`);
      const usage = usageSchema.parse(await response.json());
      const windows = ([["Primary limit", usage.rate_limit?.primary_window], ["Secondary limit", usage.rate_limit?.secondary_window]] as const)
        .flatMap(([fallback, window]) => window ? [{ label: label(window.limit_window_seconds, fallback), usedPercent: window.used_percent, resetsAt: window.reset_at ? window.reset_at < 1e12 ? window.reset_at * 1_000 : window.reset_at : null }] : []);
      measured = { windows, error: null, resetCredits: await resetCredits, at: Date.now() };
    } catch (error) {
      if (!publish) this.usage.set(account.id, { windows: previous?.windows ?? [], error: error instanceof Error ? error.message : String(error), resetCredits: await resetCredits, at: Date.now() });
      return;
    }
    const report = { action: "usage", id: account.id, usage: { windows: measured.windows, observedAt: measured.at, resetCredits: measured.resetCredits, resetCreditsError: measured.resetCredits === null } };
    this.usage.set(account.id, measured);
    if (publish) await publish(report);
    else {
      void this.call(report).catch(() => {});
    }
  }

  private async start() {
    if (!await this.user()) throw new Error("Sign in to Cloudroom to add Codex accounts. They work in Local and Cloud threads.");
    const response = await postJson(`${AUTH}/api/accounts/deviceauth/usercode`, { client_id: CLIENT_ID });
    if (!response.ok) throw new Error(`OpenAI could not start the Codex sign-in (HTTP ${response.status}).`);
    const started = z.object({ device_auth_id: z.string(), user_code: z.string() }).parse(await response.json());
    const sessionId = randomUUID(), expiresAt = Date.now() + SIGN_IN_MS;
    this.signIns.set(sessionId, { authId: started.device_auth_id, userCode: started.user_code, expiresAt });
    return { sessionId, verificationUri: `${AUTH}/codex/device`, userCode: started.user_code, expiresAt };
  }

  /** Once the user approves the code, the new account's tokens go straight to the website. */
  private async poll(sessionId: string): Promise<{ status: "pending" | "complete" | "error"; message: string | null }> {
    const signIn = this.signIns.get(sessionId);
    if (!signIn || Date.now() > signIn.expiresAt) {
      this.signIns.delete(sessionId);
      return { status: "error", message: "This code expired. Start again." };
    }
    try {
      const response = await postJson(`${AUTH}/api/accounts/deviceauth/token`, { device_auth_id: signIn.authId, user_code: signIn.userCode });
      const body: unknown = await response.json().catch(() => null);
      const approved = z.object({ authorization_code: z.string(), code_verifier: z.string() }).safeParse(body);
      if (!response.ok || !approved.success) {
        if (!/denied|declined/iu.test(JSON.stringify(body ?? ""))) return { status: "pending", message: null };
        this.signIns.delete(sessionId);
        return { status: "error", message: "Codex sign-in was declined." };
      }
      this.signIns.delete(sessionId);
      const exchanged = await postJson(`${AUTH}/oauth/token`, { grant_type: "authorization_code", code: approved.data.authorization_code, redirect_uri: `${AUTH}/deviceauth/callback`, client_id: CLIENT_ID, code_verifier: approved.data.code_verifier }, true);
      if (!exchanged.ok) throw new Error(`OpenAI did not finish the Codex sign-in (HTTP ${exchanged.status}).`);
      await this.save({ action: "add", tokens: tokensSchema.parse(await exchanged.json()) });
      return { status: "complete", message: null };
    } catch (error) {
      return { status: "error", message: error instanceof Error ? error.message : String(error) };
    }
  }
}
