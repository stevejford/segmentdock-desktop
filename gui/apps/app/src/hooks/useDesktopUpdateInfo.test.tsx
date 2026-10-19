// @vitest-environment jsdom
import type { ReactNode } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, renderHook, waitFor } from "@testing-library/react";
import type { BbDesktopInfo } from "@cloudroom/desktop-contract";
import { afterEach, expect, it, vi } from "vitest";
import {
  LATEST_DESKTOP_RELEASE_QUERY_KEY,
  useDesktopUpdateInfo,
} from "./useDesktopUpdateInfo";

const desktop = vi.hoisted(() => ({
  getInfo: vi.fn(),
  onChange: vi.fn(() => () => {}),
}));
vi.mock("@/lib/bb-desktop", () => ({ getBbDesktopInfo: () => desktop }));

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

it("waits for desktop policy, blocks disabled update requests/offers, and preserves the missing-policy fallback", async () => {
  const info: BbDesktopInfo = {
    version: "v107",
    platform: "linux",
    lastCheckedAt: null,
    latestVersion: null,
    pendingVersion: null,
    updateAvailable: false,
    updateDownloaded: false,
  };
  const fetch = vi.fn<typeof globalThis.fetch>(
    async () => new Response(JSON.stringify({ version: "108" })),
  );
  vi.stubGlobal("fetch", fetch);
  const clients: QueryClient[] = [];
  const render = (cached = false) => {
    const client = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });
    clients.push(client);
    if (cached) client.setQueryData(LATEST_DESKTOP_RELEASE_QUERY_KEY, "108");
    return renderHook(useDesktopUpdateInfo, {
      wrapper: ({ children }: { children: ReactNode }) => (
        <QueryClientProvider client={client}>{children}</QueryClientProvider>
      ),
    });
  };
  try {
    let resolve!: (value: BbDesktopInfo) => void;
    desktop.getInfo.mockReturnValueOnce(
      new Promise<BbDesktopInfo>((done) => {
        resolve = done;
      }),
    );
    const disabled = render(true);
    await act(async () => {
      await Promise.resolve();
    });
    expect(fetch).not.toHaveBeenCalled();
    await act(async () => {
      resolve({
        ...info,
        updatesEnabled: false,
        latestVersion: "v108",
        updateAvailable: true,
      });
    });
    expect(fetch).not.toHaveBeenCalled();
    expect(disabled.result.current.desktopInfo).toMatchObject({
      updatesEnabled: false,
      latestVersion: null,
      updateAvailable: false,
      updateDownloaded: false,
    });
    disabled.unmount();
    desktop.getInfo.mockResolvedValueOnce(info);
    const normal = render();
    await waitFor(() =>
      expect(normal.result.current.desktopInfo).toMatchObject({
        latestVersion: "v108",
        updateAvailable: true,
      }),
    );
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(fetch.mock.calls[0]?.[0]).toBe(
      "https://downloads.segmentdock.com/latest.json",
    );
  } finally {
    clients.forEach((client) => client.clear());
  }
});
