import { useEffect } from 'react';
import { useHrDoor, watchDoor } from '@/lib/hr-door';
import { askHrAccess } from './hr-access';

const EVERY_MINUTE = 60_000;
/** How often the server is asked again once it has answered. */
const NOW_AND_THEN = 10 * EVERY_MINUTE;

/**
 * Keeps up with the door while the HR pages are on the screen: what the person may do there, and what they have to set up
 * first. Two-step or the password can change in another tab, so a closed door is asked about on every return.
 */
export function useDoorWatch() {
  useEffect(() => {
    const leave = watchDoor();
    let askedAt = 0;
    const ask = () => {
      askedAt = Date.now();
      // Without an answer the pages work as if there was no door, and the server refuses what it must.
      askHrAccess().catch(() => {});
    };
    const isStale = () => Date.now() - askedAt >= NOW_AND_THEN;
    const onReturn = () => {
      if (document.visibilityState !== 'visible') return;
      const { access } = useHrDoor.getState();
      if (!access || access.state !== 'OPEN' || isStale()) ask();
    };
    const timer = window.setInterval(() => { if (!useHrDoor.getState().access || isStale()) ask(); }, EVERY_MINUTE);
    window.addEventListener('focus', onReturn);
    document.addEventListener('visibilitychange', onReturn);
    ask();
    return () => {
      window.clearInterval(timer);
      window.removeEventListener('focus', onReturn);
      document.removeEventListener('visibilitychange', onReturn);
      leave();
    };
  }, []);
}
