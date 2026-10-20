// @vitest-environment jsdom
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, expect, it, vi } from "vitest";
import { makeProviderInfo } from "@cloudroom/test-helpers/domain-fixtures";
import { ProviderSetupConnections } from "./ProvidersSettingsSection";
const mocks = vi.hoisted(() => ({
  catalog: [] as any[],
  states: [] as any[],
  statuses: {} as any,
  installable: [] as any[],
  install: vi.fn(),
  models: vi.fn(),
  refetch: vi.fn().mockResolvedValue({ isError: false }),
}));
vi.mock("@/hooks/queries/system-queries", () => ({
  useSystemProviders: () => ({ data: mocks.catalog, refetch: mocks.refetch }),
  useInstallableProviders: () => ({
    data: mocks.installable,
    refetch: mocks.refetch,
  }),
  useHostProviderCliStatus: () => ({
    data: mocks.statuses,
    refetch: mocks.refetch,
  }),
  useSystemProviderStates: () => ({
    data: { providers: mocks.states },
    refetch: mocks.refetch,
  }),
  useSystemConfig: () => ({ data: null }),
}));
vi.mock("@/hooks/useHostDaemon", () => ({
  useHostDaemon: () => ({ localDaemonHostId: "fixture-host" }),
}));
vi.mock("@/components/provider-cli/provider-cli-install", async (original) => ({
  ...(await original<object>()),
  useProviderCliInstallRunner: () => ({
    failuresByJobKey: new Map(),
    queuedJobKeys: new Set(),
    runningJobKey: null,
    startInstall: mocks.install,
  }),
}));
vi.mock("@/lib/sdk", () => ({ sdk: { providers: { models: mocks.models } } }));
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
  mocks.catalog = [];
  mocks.installable = [];
  mocks.states = [];
  mocks.statuses = {};
});
function view(onPick = vi.fn()) {
  const changed = vi.fn().mockResolvedValue(undefined);
  render(
    <QueryClientProvider client={new QueryClient()}>
      <ProviderSetupConnections onChanged={changed} onPick={onPick} />
    </QueryClientProvider>,
  );
  return { onPick, changed };
}
it("installs missing catalog entries through the existing host installer only after a click", () => {
  mocks.installable = [
    makeProviderInfo({ id: "acp-opencode", displayName: "OpenCode" }),
  ];
  view();
  expect(mocks.install).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", { name: "Install OpenCode" }));
  expect(mocks.install).toHaveBeenCalledWith(
    expect.objectContaining({
      hostId: "fixture-host",
      issue: expect.objectContaining({
        provider: "acp-opencode",
        action: expect.objectContaining({ kind: "install" }),
      }),
    }),
  );
});
it("requires actual model discovery before selecting a connected provider", async () => {
  mocks.catalog = [
    makeProviderInfo({
      id: "acp-cursor",
      displayName: "Cursor",
      available: true,
    }),
  ];
  mocks.states = [{ providerId: "acp-cursor", status: "ready" }];
  mocks.models
    .mockResolvedValueOnce({ models: [], modelLoadError: null })
    .mockResolvedValueOnce({
      models: [{ id: "fixture-model" }],
      modelLoadError: null,
    });
  const p = view();
  expect(screen.getByText("Local only")).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "Use Cursor" }));
  await screen.findByRole("alert");
  expect(p.onPick).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", { name: "Use Cursor" }));
  await waitFor(() => expect(p.onPick).toHaveBeenCalledWith("acp-cursor"));
  expect(mocks.models).toHaveBeenCalledWith({
    hostId: "fixture-host",
    providerId: "acp-cursor",
  });
});
it("keeps connection retries explicit and refreshes the callers saved-agent view", async () => {
  const p = view();
  fireEvent.click(screen.getByRole("button", { name: "Check connection" }));
  await waitFor(() => expect(p.changed).toHaveBeenCalledTimes(1));
  expect(mocks.refetch).toHaveBeenCalledTimes(4);
  expect(p.onPick).not.toHaveBeenCalled();
});
