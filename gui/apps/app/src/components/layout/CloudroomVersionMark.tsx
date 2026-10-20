import { cn } from "@cloudroom/shared-ui/lib/utils";
import {
  useDesktopUpdate,
  useInstallDesktopUpdate,
} from "@/hooks/queries/cloudroom-queries";
import { SegmentDockLogo } from "@/components/agent/SegmentDockLogo";
import { CHROME_ROW_CLASS, getBbDesktopInfo } from "@/lib/bb-desktop";

export function CloudroomVersionMark() {
  if (getBbDesktopInfo() === null) return null;

  return (
    <div className="flex min-h-12 shrink-0 items-center justify-center gap-4 px-4 pb-1 select-none text-sm text-muted-foreground max-md:hidden">
      <DesktopUpdateNote />
      <SegmentDockLogo full />
    </div>
  );
}

function DesktopUpdateNote() {
  const update = useDesktopUpdate().data;
  const install = useInstallDesktopUpdate();
  if (!update) return null;
  if (update.installing || install.isPending || install.isSuccess)
    return <>restarting for {update.version} · </>;
  const when =
    update.minutes === null
      ? "after agents finish"
      : `in ~${update.minutes} min`;
  return (
    <>
      {update.version} installs {when} ·{" "}
      <button
        type="button"
        className="pointer-events-auto underline-offset-2 hover:text-foreground hover:underline"
        onClick={() => install.mutate()}
      >
        restart now
      </button>
      {" · "}
    </>
  );
}

export function CompactHeaderVersionMark() {
  return (
    <div
      className={cn(
        CHROME_ROW_CLASS,
        "pointer-events-none fixed inset-x-0 top-[env(safe-area-inset-top)] z-10 justify-center select-none",
      )}
    >
      <SegmentDockLogo full />
    </div>
  );
}
