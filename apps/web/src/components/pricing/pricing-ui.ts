import { toast } from 'sonner';
import { getApiErrorMessage } from '@/lib/api-error';

/** Shared look of the pricing screens (B2.1). */
export const caption = 'block text-xs font-medium text-muted-foreground';
export const section = 'space-y-3 rounded-xl border border-border bg-card p-4';
export const th = 'py-2 pr-3 font-medium';
export const td = 'py-1.5 pr-3 align-top';
export const selectClass = 'h-9 w-full rounded-md border border-input bg-background px-2 text-sm';
export const fail = (fallback: string) => (e: unknown) => toast.error(getApiErrorMessage(e, fallback));
