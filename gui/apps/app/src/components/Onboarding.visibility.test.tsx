// @vitest-environment jsdom
import { act, cleanup, renderHook } from "@testing-library/react";
import { afterEach, expect, it } from "vitest";
import { useSetupVisibility } from "./Onboarding";
import { useIsBrowserDimmingModalOpen } from "@/hooks/useBrowserDimmingModal";
afterEach(cleanup);
it("keeps first-run setup mounted when chat import creates projects, until the user finishes", () => {
 const { result, rerender } = renderHook(({ eligible }) => ({ ...useSetupVisibility(eligible), browserHidden: useIsBrowserDimmingModalOpen() }), { initialProps: { eligible: true } });
 expect(result.current.visible).toBe(true);
 expect(result.current.browserHidden).toBe(true);
 rerender({ eligible: false }); expect(result.current.visible).toBe(true);
 expect(result.current.browserHidden).toBe(true);
 act(() => result.current.close()); expect(result.current.visible).toBe(false);
 expect(result.current.browserHidden).toBe(false);
 rerender({ eligible: true }); expect(result.current.visible).toBe(true);
 expect(result.current.browserHidden).toBe(true);
});

it("lets setup close while its eligibility remains true and reopens only when requested again", () => {
 const { result, rerender } = renderHook(({ eligible }) => ({ ...useSetupVisibility(eligible), browserHidden: useIsBrowserDimmingModalOpen() }), { initialProps: { eligible: true } });
 act(() => result.current.close());
 expect(result.current.visible).toBe(false);
 expect(result.current.browserHidden).toBe(false);
 rerender({ eligible: true });
 expect(result.current.visible).toBe(false);
 rerender({ eligible: false });
 rerender({ eligible: true });
 expect(result.current.visible).toBe(true);
});
