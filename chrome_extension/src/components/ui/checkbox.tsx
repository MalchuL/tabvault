import * as React from "react";
import * as CheckboxPrimitive from "@radix-ui/react-checkbox";
import { Check, Minus } from "lucide-react";

import { cn } from "@/lib/utils";

/**
 * Render an accessible checkbox with a visual check indicator.
 * @param {React.ComponentPropsWithoutRef<typeof CheckboxPrimitive.Root>} props - Checked state, handlers, and styles.
 * @returns {React.JSX.Element} The checkbox control.
 */
const Checkbox = React.forwardRef<
  React.ElementRef<typeof CheckboxPrimitive.Root>,
  React.ComponentPropsWithoutRef<typeof CheckboxPrimitive.Root>
>(({ className, ...props }, ref) => (
  <CheckboxPrimitive.Root
    ref={ref}
    className={cn(
      "group/check relative grid place-content-center peer before:absolute before:-inset-[5px] h-4 w-4 shrink-0 rounded-[4px] border border-primary bg-card text-primary-foreground hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-1 disabled:cursor-not-allowed disabled:opacity-50 data-[state=checked]:bg-primary data-[state=indeterminate]:bg-primary",
      className
    )}
    {...props}
  >
    <CheckboxPrimitive.Indicator
      className={cn("grid place-content-center text-current")}
    >
      <Check className="size-3.5 group-data-[state=indeterminate]/check:hidden" />
      <Minus className="hidden size-3.5 group-data-[state=indeterminate]/check:block" />
    </CheckboxPrimitive.Indicator>
  </CheckboxPrimitive.Root>
));
Checkbox.displayName = CheckboxPrimitive.Root.displayName;

export { Checkbox };
