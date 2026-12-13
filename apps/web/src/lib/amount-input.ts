import type { ChangeEvent } from 'react';
import { toast } from 'sonner';

/** A minus sign, typed or pasted, or the brackets the app itself prints a negative figure in. */
const NEGATIVE = /[-−–(]/;

/**
 * onChange for a box that takes a positive amount: digits and a point. A negative
 * figure is refused out loud and the box keeps what it had, so "-5" is never
 * quietly turned into 5.
 */
export function onAmount(set: (value: string) => void) {
  return (event: ChangeEvent<HTMLInputElement>) => {
    const value = event.target.value;
    if (NEGATIVE.test(value)) {
      toast.error('Amounts cannot be negative. Enter a positive figure.', { id: 'negative-amount' });
      return;
    }
    set(value.replace(/[^\d.]/g, ''));
  };
}
