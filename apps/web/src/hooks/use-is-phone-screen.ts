import { useEffect, useState } from 'react';

/** Whether the screen is phone-width (Tailwind's `sm` breakpoint, 640px). The
 *  phone layouts lean on it to leave the desktop tables alone. */
export function useIsPhoneScreen(): boolean {
  const [phone, setPhone] = useState(() => {
    if (typeof window === 'undefined' || !window.matchMedia) return false;
    return window.matchMedia('(max-width: 639px)').matches;
  });

  useEffect(() => {
    if (typeof window === 'undefined' || !window.matchMedia) return undefined;
    const mql = window.matchMedia('(max-width: 639px)');
    const onChange = (event: MediaQueryListEvent) => setPhone(event.matches);
    setPhone(mql.matches);
    mql.addEventListener('change', onChange);
    return () => mql.removeEventListener('change', onChange);
  }, []);

  return phone;
}
