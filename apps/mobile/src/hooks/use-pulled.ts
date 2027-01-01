import { useState } from 'react';

/**
 * Reading something again because somebody asked for it: the spinner over a list turns only then, and not each time the list
 * is read again by itself.
 */
export function usePulled(read: () => Promise<unknown>): { pulled: boolean; pull: () => Promise<void> } {
  const [pulled, setPulled] = useState(false);
  async function pull() {
    setPulled(true);
    try {
      await read();
    } finally {
      setPulled(false);
    }
  }
  return { pulled, pull };
}
