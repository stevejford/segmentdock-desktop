import { agentExecutionTarget } from "../useStartingMachine";
// @vitest-environment jsdom
import { act, cleanup, renderHook, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { ReactNode } from "react";
import { afterEach, expect, it, vi } from "vitest";
import { sdk } from "@/lib/sdk";
import { cloudAcpModelCatalogs, cloudCanRunHarness, cloudFeatureSupported, cloudReasoningLevels, cloudroomStatusSchema, useCloudroomThreadWorkspace, useCloudroomThread } from "./cloudroom-queries";

vi.mock("@/lib/sdk", () => ({ sdk: { cloudroom: { threadWorkspace: vi.fn() } } }));
const clients: QueryClient[] = [];
afterEach(() => { cleanup(); clients.forEach(client => client.clear()); clients.length = 0; vi.resetAllMocks(); vi.unstubAllGlobals(); });
function mount(enabled = false) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } }); clients.push(client);
  const wrapper = ({ children }: { children: ReactNode }) => <QueryClientProvider client={client}>{children}</QueryClientProvider>;
  return renderHook(({ enabled }) => useCloudroomThreadWorkspace("thread", enabled), { wrapper, initialProps: { enabled } });
}

it("uses the cloud model's reasoning levels rather than the local model catalog", () => {
  const status = cloudroomStatusSchema.parse({ ready: true, projectId: null, repository: "/code/test", model: "sol", error: null, harnesses: [
    { id: "codex", reasoning_levels: ["high"], models: [{ model: "sol", reasoning_levels: ["high", "xhigh", "max"] }, { model: "basic", reasoning_levels: ["high"] }] },
    { id: "pi", provider: "openrouter", reasoning_levels: ["none", "high"] },
  ] });
  expect(cloudReasoningLevels(status, "codex", "sol")).toEqual(["high", "xhigh", "max"]);
  expect(cloudReasoningLevels(status, "codex", "basic")).toEqual(["high"]);
  expect(cloudReasoningLevels(status, "codex", "unknown")).toEqual([]);
  expect(cloudReasoningLevels(status, "pi", "openrouter/model")).toEqual(["none", "high"]);
  expect(cloudReasoningLevels(undefined, "codex", "sol")).toEqual([]);
});

it("reads an empty cloud folder and later Git metadata without preparing or copying it", async () => {
  const empty = { path: "/code/project", branch: null, head: null };
  vi.mocked(sdk.cloudroom.threadWorkspace).mockResolvedValue(empty);
  const hook = mount();
  expect(sdk.cloudroom.threadWorkspace).not.toHaveBeenCalled();
  hook.rerender({ enabled: true });
  await waitFor(() => expect(hook.result.current.data).toEqual(empty));
  expect(sdk.cloudroom.threadWorkspace).toHaveBeenCalledWith("thread", expect.any(AbortSignal));
  const cloned = { ...empty, branch: "main", head: "a".repeat(40) };
  vi.mocked(sdk.cloudroom.threadWorkspace).mockResolvedValue(cloned);
  await act(() => hook.result.current.refetch());
  await waitFor(() => expect(hook.result.current.data).toEqual(cloned));
});

it("keeps an unavailable core distinct from an empty folder", async () => {
  vi.mocked(sdk.cloudroom.threadWorkspace).mockRejectedValue(new Error("Core offline"));
  const hook = mount(true);
  await waitFor(() => expect(hook.result.current.isError).toBe(true));
  expect(hook.result.current.data).toBeUndefined();
  vi.mocked(sdk.cloudroom.threadWorkspace).mockResolvedValue({ path: "/code/project", branch: null, head: null });
  await act(() => hook.result.current.refetch());
  await waitFor(() => expect(hook.result.current.isError).toBe(false));
});

it("reads quota metadata additively while retaining the original model and usable legacy thread state", async () => {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } }); clients.push(client);
  const wrapper = ({ children }: { children: ReactNode }) => <QueryClientProvider client={client}>{children}</QueryClientProvider>;
  const legacy = { sessionId: "cr_same", paused: false, model: "gpt-6.1-sol", reasoning: "medium", error: null, pendingDelivery: 0 };
  let value: unknown = legacy;
  vi.stubGlobal("fetch", vi.fn(async () => Response.json(value)));
  const hook = renderHook(() => useCloudroomThread("thread", true), { wrapper });
  await waitFor(() => expect(hook.result.current.data).toMatchObject(legacy));
  expect(hook.result.current.data?.quotaRecovery).toBeUndefined();
  value = { ...legacy, quotaRecovery: { state: "pending", issue: "Saving this sandbox before account recovery" } };
  await act(() => hook.result.current.refetch());
  await waitFor(() => expect(hook.result.current.data).toMatchObject({ ...legacy, quotaRecovery: { state: "pending" } }));
  value = { ...legacy, quotaRecovery: { state: "unsupported", issue: "Malformed advisory field" } };
  await act(() => hook.result.current.refetch());
  await waitFor(() => expect(hook.result.current.data).toMatchObject({ ...legacy, quotaRecovery: null }));
  expect(hook.result.current.isError).toBe(false);
});

it("keeps OMP selectors exact and treats missing or null Cloud discovery as unavailable", () => {
  const base = { ready: true, projectId: null, repository: "/code", model: null, error: null };
  const status = cloudroomStatusSchema.parse({ ...base, harnesses: [{ id: "omp", reasoning_levels: ["high"], models: [{ model: "provider/model", reasoning_levels: ["none", "high"] }] }] });
  expect(cloudCanRunHarness("acp-omp")).toBe(true);
  expect(cloudCanRunHarness("acp-grok")).toBe(false);
  expect(cloudAcpModelCatalogs(status)["acp-omp"]).toMatchObject([{ model: "provider/model", supportedReasoningEfforts: [{ reasoningEffort: "none" }, { reasoningEffort: "high" }] }]);
  expect(cloudReasoningLevels(status, "acp-omp", "provider/model")).toEqual(["none", "high"]);
  expect(cloudReasoningLevels(status, "acp-omp", "model")).toEqual([]);
  for (const harnesses of [[], null, [{ id: "omp", reasoning_levels: ["high"], models: null }]]) {
    expect(cloudAcpModelCatalogs(cloudroomStatusSchema.parse({ ...base, harnesses }))["acp-omp"]).toBeNull();
  }
  expect(cloudAcpModelCatalogs(cloudroomStatusSchema.parse({ ...base, harnesses: [{ id: "omp", reasoning_levels: [], models: [] }] }))["acp-omp"]).toEqual([]);
});

it("uses the Cloud Antigravity catalog and requires Antigravity compaction support", () => {
  const status = cloudroomStatusSchema.parse({
    ready: true, projectId: null, repository: "/code", model: null, error: null, compact: true,
    harnesses: [
      { id: "omp", reasoning_levels: ["high"], models: [{ model: "other/model", reasoning_levels: ["high"] }] },
      { id: "antigravity", compact: true, reasoning_levels: ["high"], models: [{ model: "gemini-4-neon", reasoning_levels: ["high", "xhigh"] }] },
    ],
  });
  expect(cloudCanRunHarness("acp-antigravity")).toBe(true);
  expect(cloudAcpModelCatalogs(status)["acp-antigravity"]).toMatchObject([{ model: "gemini-4-neon" }]);
  expect(cloudAcpModelCatalogs(status)["acp-omp"]).toMatchObject([{ model: "other/model" }]);
  expect(cloudReasoningLevels(status, "acp-antigravity", "gemini-4-neon")).toEqual(["high", "xhigh"]);
  expect(cloudFeatureSupported(status, "acp-antigravity", "compact")).toBe(true);
  expect(cloudFeatureSupported({ ...status, harnesses: [] }, "acp-antigravity", "compact")).toBe(false);
});

it("keeps Antigravity local when Cloud is only the default and offers no models", () => {
  const provider = "acp-antigravity";
  const defaultCatalog = cloudAcpModelCatalogs(undefined);
  const explicitCatalog = cloudAcpModelCatalogs(undefined, true);
  expect(defaultCatalog[provider]).toBeUndefined();
  expect(explicitCatalog[provider]).toBeNull();
  expect(agentExecutionTarget("cloud", false, provider, false)).toBe("local");
  expect(agentExecutionTarget("cloud", false, provider, true)).toBe("cloud");
  expect(agentExecutionTarget("cloud", true, provider, false)).toBe("cloud");
});
