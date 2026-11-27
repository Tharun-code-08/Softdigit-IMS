import * as React from "react";

import { cn } from "@/lib/cn";
import { fieldSize, fieldSurface } from "@/lib/field-styles";

const Input = React.forwardRef<HTMLInputElement, React.InputHTMLAttributes<HTMLInputElement>>(
  ({ className, type, ...props }, ref) => {
    return (
      <input
        type={type}
        className={cn(
          "flex w-full max-sm:text-base file:border-0 file:bg-transparent file:text-sm file:font-medium file:text-foreground read-only:bg-muted/60 read-only:hover:border-[hsl(var(--field-border))]",
          fieldSize,
          fieldSurface,
          className
        )}
        ref={ref}
        {...props}
      />
    );
  }
);
Input.displayName = "Input";

export { Input };
