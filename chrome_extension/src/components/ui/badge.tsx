import type { ComponentProps } from "react";
import { cn } from "@/lib/utils";

/** Render a compact label with optional controls. @param {ComponentProps<"span">} props - Native span attributes and badge contents. @returns {React.ReactElement} Styled badge. */
export function Badge({ className, ...props }: ComponentProps<"span">) {
  return (
    <span
      data-slot="badge"
      className={cn(
        "inline-flex max-w-full items-center gap-1 rounded-md border border-transparent bg-secondary px-2 py-0.5 text-xs font-medium text-secondary-foreground",
        className
      )}
      {...props}
    />
  );
}
