import clsx from 'clsx';

export type ButtonVariant = 'primary' | 'secondary' | 'danger' | 'ghost';
export type ButtonSize = 'sm' | 'md';

/** Class names for a button or a link styled as one, so every screen's buttons match. */
export function buttonClass(variant: ButtonVariant = 'secondary', size: ButtonSize = 'md', extra?: string) {
  return clsx(
    'inline-flex items-center justify-center gap-1.5 rounded-md font-medium transition-colors disabled:cursor-not-allowed disabled:opacity-50',
    size === 'sm' ? 'px-2.5 py-1 text-xs' : 'px-3 py-1.5 text-sm',
    variant === 'primary' && 'bg-primary text-primary-foreground hover:bg-primary-hover',
    variant === 'secondary' && 'border border-slate-300 bg-white text-slate-800 hover:bg-slate-100',
    variant === 'danger' && 'bg-red-700 text-white hover:bg-red-800',
    variant === 'ghost' && 'text-slate-700 hover:bg-slate-100',
    extra,
  );
}
