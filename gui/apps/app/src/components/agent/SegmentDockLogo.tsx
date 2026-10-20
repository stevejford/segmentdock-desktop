import { cn } from "@cloudroom/shared-ui/lib/utils";

export function SegmentDockLogo({
  className,
  full = false,
}: {
  className?: string;
  full?: boolean;
}) {
  if (full) {
    return (
      <span
        role="img"
        aria-label="SegmentDock"
        className={cn(
          "inline-flex min-w-0 items-center gap-2 select-none text-foreground",
          className,
        )}
      >
        <img
          src="/icon-192.png"
          width={36}
          height={36}
          alt=""
          aria-hidden
          draggable={false}
          className="size-9 shrink-0 object-contain max-md:size-8"
        />
        <span
          aria-hidden
          className="whitespace-nowrap text-[22px] font-[750] tracking-[-0.035em] max-md:text-xl"
        >
          SegmentDock<span className="text-primary">.</span>
        </span>
      </span>
    );
  }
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
