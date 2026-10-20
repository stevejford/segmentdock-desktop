// @vitest-environment jsdom
import { act, cleanup, renderHook, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, expect, it, vi } from "vitest";
import type { ReactNode } from "react";
import { useCloudroomSignIn } from "./cloudroom-queries";
const mocks = vi.hoisted(() => ({ start: vi.fn(), cancel: vi.fn(), open: vi.fn(), error: vi.fn() }));
vi.mock("@/lib/sdk", () => ({ sdk: { cloudroom: { signIn: mocks.start, cancel: mocks.cancel } } }));
vi.mock("@/lib/url-open-routing", () => ({ openUrlInExternalBrowser: mocks.open }));
vi.mock("@/components/ui/app-toast", () => ({ appToast: { error: mocks.error } }));
afterEach(() => { cleanup(); vi.clearAllMocks(); });
it("retains the actual handoff URL if launching a browser fails, and cancellation clears it", async () => {
 const url = "https://segmentdock.com/desktop?fixture=local-test";
 mocks.start.mockResolvedValue({ url }); mocks.open.mockRejectedValue(Error("blocked")); mocks.cancel.mockResolvedValue(undefined);
 const client = new QueryClient();
 const wrapper = ({ children }: { children: ReactNode }) => <QueryClientProvider client={client}>{children}</QueryClientProvider>;
 const { result } = renderHook(() => useCloudroomSignIn(), { wrapper });
 await act(async () => { await result.current.mutateAsync("signIn"); });
 await waitFor(() => expect(result.current.data).toBe(url)); expect(mocks.open).toHaveBeenCalledWith(url);
 expect(mocks.error).toHaveBeenCalled();
 await act(async () => { await result.current.mutateAsync("cancel"); });
 await waitFor(() => expect(result.current.data).toBeNull()); expect(mocks.cancel).toHaveBeenCalledTimes(1);
});
