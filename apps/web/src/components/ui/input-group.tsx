import * as React from "react";

import { cn } from "@/lib/cn";
import { Input } from "@/components/ui/input";
import { getRegionalFormat } from "@/lib/regional-format";

type InputGroupProps = React.InputHTMLAttributes<HTMLInputElement> & {
  /** Text in the grey box joined to the field's left edge, such as a currency code. */
  prefix: React.ReactNode;
  /** Classes for the outer box (width, margins). `className` styles the input itself. */
  groupClassName?: string;
};

/**
 * A field with a label box joined to its left edge, e.g. "INR | 250.00". The box and the
 * field share one border, which turns blue as a whole when the field is focused.
 */
const InputGroup = React.forwardRef<HTMLInputElement, InputGroupProps>(
  ({ prefix, groupClassName, className, ...props }, ref) => (
    <div
      className={cn(
        "group/field flex w-full items-stretch overflow-hidden rounded-md border border-[hsl(var(--field-border))] bg-card transition-[border-color,box-shadow]",
        "hover:border-[hsl(var(--field-border-hover))]",
        "focus-within:border-[hsl(var(--field-focus))] focus-within:ring-[3px] focus-within:ring-[hsl(var(--field-focus)/0.15)]",
        "has-[[aria-invalid=true]]:border-destructive",
        groupClassName,
      )}
    >
      <span className="flex shrink-0 items-center border-r border-[hsl(var(--field-border))] bg-[hsl(var(--field-addon))] px-3 text-sm text-muted-foreground">
        {prefix}
      </span>
      <Input
        ref={ref}
        className={cn(
          // 38px inside the group's 1px border: the whole field is 40px, like the others.
          "h-[38px] min-w-0 flex-1 rounded-none border-0 hover:border-0 focus:ring-0 focus:border-0",
          className,
        )}
        {...props}
      />
    </div>
  ),
);
InputGroup.displayName = "InputGroup";

/** A money field prefixed with the company's currency code (INR by default). */
const MoneyInput = React.forwardRef<HTMLInputElement, Omit<InputGroupProps, "prefix">>((props, ref) => (
  <InputGroup ref={ref} prefix={getRegionalFormat().currency} type="number" step="0.01" min="0" inputMode="decimal" {...props} />
));
MoneyInput.displayName = "MoneyInput";

export { InputGroup, MoneyInput };
