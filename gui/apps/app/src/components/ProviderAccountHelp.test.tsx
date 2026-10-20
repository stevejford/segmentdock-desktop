// @vitest-environment jsdom
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { ProviderAccountHelp } from "./ProviderAccountHelp";
const mocks = vi.hoisted(() => ({ open: vi.fn(), error: vi.fn() }));
vi.mock("@/lib/url-open-routing", () => ({
  openUrlInExternalBrowser: mocks.open,
}));
vi.mock("@/components/ui/app-toast", () => ({
  appToast: { error: mocks.error },
}));
vi.mock("@cloudroom/shared-ui/responsive-overlay", () => ({
  PersistentResponsiveDrawerShell: ({
    open,
    children,
  }: {
    open: boolean;
    children: React.ReactNode;
  }) => (open ? <div role="dialog">{children}</div> : null),
}));
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});
for (const [id, name, destination] of [
  ["codex", "ChatGPT", "https://chatgpt.com/auth/login"],
  ["claude-code", "Claude", "https://claude.ai/login"],
  ["acp-cursor", "Cursor", "https://cursor.com/dashboard"],
]) {
  it(`${id} preserves setup while the official account page opens, then checks through the caller`, async () => {
    const check = vi.fn().mockResolvedValue(undefined);
    mocks.open.mockResolvedValue(undefined);
    render(<ProviderAccountHelp providerId={id!} onCheck={check} />);
    fireEvent.click(screen.getByRole("button", { name: "Need an account?" }));
    expect(mocks.open).not.toHaveBeenCalled();
    expect(check).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: `Open ${name}` }));
    await screen.findByText("Come back to connect");
    expect(mocks.open).toHaveBeenCalledWith(destination);
    expect(screen.getByRole("link", { name: "Browser didn’t open? Open account page" }).getAttribute("href")).toBe(destination);
    expect(check).not.toHaveBeenCalled();
    fireEvent.click(
      screen.getByRole("button", { name: "I’m back — check connection" }),
    );
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(check).toHaveBeenCalledTimes(1);
  });
}
it("does not invent account creation for multi-provider agents", () => {
  render(<ProviderAccountHelp providerId="acp-opencode" />);
  expect(screen.queryByRole("button")).toBeNull();
});
it("keeps failed connection checks recoverable and never interprets a browser return as authentication", async () => {
  const check = vi.fn().mockRejectedValue(new Error("Connection unavailable"));
  render(<ProviderAccountHelp providerId="codex" onCheck={check} />);
  fireEvent.click(screen.getByText("Need an account?"));
  fireEvent.click(screen.getByText("I already have an account"));
  await waitFor(() =>
    expect(mocks.error).toHaveBeenCalledWith("Connection unavailable"),
  );
  expect(screen.getByRole("dialog")).toBeTruthy();
  fireEvent.click(screen.getByText("Close"));
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(mocks.open).not.toHaveBeenCalled();
});
