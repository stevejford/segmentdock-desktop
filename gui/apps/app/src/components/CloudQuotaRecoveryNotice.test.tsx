// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, expect, it } from "vitest";
import { CloudQuotaRecoveryNotice } from "./CloudQuotaRecoveryNotice";

afterEach(cleanup);
it.each(["pending", "cancelled", "continued"] as const)(
  "shows %s as a neutral live status alongside existing errors",
  (state) => {
    render(
      <>
        <div role="alert">Existing account error</div>
        <CloudQuotaRecoveryNotice
          threadId="recovery-thread"
          recovery={{
            state,
            issue: "Existing sandbox and conversation are preserved",
          }}
        />
      </>,
    );
    expect(screen.getByRole("status").textContent).toContain(
      "Existing sandbox and conversation are preserved",
    );
    expect(screen.getByRole("alert").textContent).toBe(
      "Existing account error",
    );
    expect(screen.queryByRole("button")).toBeNull();
  },
);
