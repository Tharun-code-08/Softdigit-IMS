/**
 * One look for every form field (text inputs, dropdowns, text areas): 40px tall, white,
 * a light grey edge that darkens on hover, and a bright blue edge with a soft glow when
 * focused. Sizes passed by a caller (for example a compact table cell) still win.
 */
export const fieldSurface =
  'rounded-md border border-[hsl(var(--field-border))] bg-card text-sm text-foreground shadow-none transition-[border-color,box-shadow] ' +
  'placeholder:text-muted-foreground/80 hover:border-[hsl(var(--field-border-hover))] ' +
  'focus:outline-hidden focus:border-[hsl(var(--field-focus))] focus:ring-[3px] focus:ring-[hsl(var(--field-focus)/0.15)] ' +
  'disabled:cursor-not-allowed disabled:bg-muted disabled:opacity-70 ' +
  'aria-[invalid=true]:border-destructive aria-[invalid=true]:focus:ring-destructive/20';

/** Height and padding of single-line fields. */
export const fieldSize = 'h-10 px-3 py-2';
