import { useState } from "react";
import { AccountsList } from "../../../../../plugins/accounts/app";
import type { AccountView } from "../../../../../plugins/accounts/src/contract";
import { Button } from "@cloudroom/shared-ui/button";

export default { title: "settings/Provider accounts" };

const account = (id: string, inUse = false): AccountView => ({
  id,
  email: `${id}@example.com`,
  name: null,
  plan: "Pro",
  inUse,
  connectionState: "connected",
  limitedUntil: null,
  error: null,
  windows: [
    {
      label: "Weekly limit",
      usedPercent: id === "personal" ? 28 : 63,
      resetsAt: null,
    },
  ],
  needsSignIn: false,
});

export function MultipleAccounts() {
  const [accounts, setAccounts] = useState([
    account("personal", true),
    account("work"),
  ]);
  return (
    <main className="mx-auto max-w-3xl p-4 sm:p-6">
      <h1 className="text-xl font-semibold">Connected accounts</h1>
      <p className="mt-2 text-[1rem] text-muted-foreground">
        Interactive preview with sample accounts.
      </p>
      <section className="mt-6 rounded-lg bg-surface-recessed p-4">
        <div className="flex items-center justify-between gap-3">
          <h2 className="text-[1rem] font-semibold">Accounts</h2>
          <Button
            variant="outline"
            onClick={() =>
              setAccounts([
                ...accounts,
                account(`account${accounts.length + 1}`),
              ])
            }
          >
            Add account
          </Button>
        </div>
        <p className="mt-3 text-[1rem] text-muted-foreground">
          Connect multiple accounts and choose the default.
        </p>
        <AccountsList
          provider="codex"
          accounts={accounts}
          onConnect={() => {}}
          onUse={(id) =>
            setAccounts(accounts.map((a) => ({ ...a, inUse: a.id === id })))
          }
          onRename={(id, name) =>
            setAccounts(accounts.map((a) => (a.id === id ? { ...a, name } : a)))
          }
          onRemove={(id) => setAccounts(accounts.filter((a) => a.id !== id))}
        />
      </section>
    </main>
  );
}

export function SignInNeeded() {
  return (
    <main className="mx-auto max-w-3xl p-4 sm:p-6">
      <h1 className="mb-5 text-xl font-semibold">Claude Code accounts</h1>
      <p className="mb-3 text-[1rem] text-muted-foreground">
        A remembered account needs a fresh sign-in.
      </p>
      <AccountsList
        provider="claude-code"
        accounts={[
          {
            ...account("local"),
            connectionState: "missing",
            needsSignIn: true,
            windows: [],
          },
        ]}
        onConnect={() => {}}
        onUse={() => {}}
        onRename={() => {}}
        onRemove={() => {}}
      />
    </main>
  );
}
