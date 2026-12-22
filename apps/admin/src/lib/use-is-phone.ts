import { useSyncExternalStore } from 'react';

const QUERY = '(max-width: 767px)';
const media = () => (typeof window.matchMedia === 'function' ? window.matchMedia(QUERY) : null);

function subscribe(onChange: () => void) {
  const m = media();
  m?.addEventListener?.('change', onChange);
  return () => m?.removeEventListener?.('change', onChange);
}

/** True on a phone-width screen, where a wide table is better shown as cards. */
export const useIsPhone = () => useSyncExternalStore(subscribe, () => media()?.matches ?? false, () => false);
