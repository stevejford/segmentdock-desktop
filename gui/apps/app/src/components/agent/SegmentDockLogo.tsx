import { cn } from "@cloudroom/shared-ui/lib/utils";

export function SegmentDockLogo({ className }: { className?: string }) {
  return (
    <img
      src="/icon-192.png"
      width={36}
      height={36}
      alt="SegmentDock"
      draggable={false}
      className={cn("size-9 shrink-0 select-none object-contain", className)}
    />
  );
}
