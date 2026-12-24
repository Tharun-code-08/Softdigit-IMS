import { useEffect } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { closeDoor, useHrDoor, watchDoor } from '@/lib/hr-door';
import { idleMs } from '@/lib/idle-time';
import { askHrAccess, forgetHrData, onOtherTab, reloadHrData } from './hr-access';

const EVERY_MINUTE = 60_000;
/** How often a company without an HR role is asked again. */
const NOW_AND_THEN = 10 * EVERY_MINUTE;
const HALF_HOUR = 30 * EVERY_MINUTE;

/**
 * Keeps up with the door while the HR pages are on the screen. The server decides when they lock; asking it once a minute
 * also tells it that somebody is there who types without saving, and brings what happened in other tabs. All times are by
 * this computer's own clock, because they are only compared with each other.
 */
export function useDoorWatch() {
  const queryClient = useQueryClient();
  useEffect(() => {
    const leave = watchDoor();
    let askedAt = 0;
    let openAt = Date.now();
    /** The last use the server has heard of. A touch it did not hear of keeps nothing open. */
    let usedAt = Date.now();
    /** The server has said whether there is a door, or does not know this address. */
    let isAnswered = false;
    /** Locked by this computer's clock alone, so the server may know better: HR is perhaps used in another tab. */
    let isByClock = false;
    const noteUse = () => { usedAt = Math.max(usedAt, Date.now() - idleMs()); };
    const lockWhenUnused = () => {
      const { access } = useHrDoor.getState();
      if (!access?.applies || access.state !== 'OPEN' || Date.now() - usedAt <= access.lockMinutes * EVERY_MINUTE) return;
      isByClock = true;
      closeDoor('LOCKED');
    };
    const ask = () => {
      askedAt = Date.now();
      askHrAccess().then(
        () => { isAnswered = true; isByClock = false; },
        // Meanwhile the pages work as if there was no door, and the server refuses what it must.
        (error: { response?: { status: number } }) => {
          if (error.response?.status === 404) isAnswered = true;
          lockWhenUnused();
        },
      );
    };
    const forgetTime = useHrDoor.subscribe(({ access }, before) => {
      if (access === before.access || access?.state !== 'OPEN') return;
      openAt = Date.now();
      isByClock = false;
      noteUse();
    });
    const look = (isMinute: boolean) => {
      const { access } = useHrDoor.getState();
      if (!access) {
        if (isAnswered) return;
        if (isMinute) ask();
        if (Date.now() - usedAt <= HALF_HOUR) noteUse();
        else {
          // Nobody was there, and it is not known whether that locks HR. The server refuses the data if it does.
          usedAt = Date.now();
          reloadHrData(queryClient);
        }
        return;
      }
      if (!access.applies) {
        if (Date.now() - askedAt >= NOW_AND_THEN) ask();
        return;
      }
      if (access.state !== 'OPEN') {
        // Two-step or the password may have been changed in another tab.
        if (access.state === 'LOCKED' ? isByClock : !isMinute) ask();
        return;
      }
      const since = Date.now() - openAt;
      // The laptop slept, or the last questions got no answer. While answers come, the server alone decides.
      if (since > 2 * EVERY_MINUTE) lockWhenUnused();
      // Coming back after a while need not wait for the next minute.
      if (isMinute || since > EVERY_MINUTE) ask();
    };
    const onReturn = () => { if (document.visibilityState === 'visible') look(false); };
    const timer = window.setInterval(() => look(true), EVERY_MINUTE);
    const stopTabs = onOtherTab((what) => {
      if (!useHrDoor.getState().access?.applies) return;
      if (what === 'locked') closeDoor('LOCKED');
      else ask();
    });
    window.addEventListener('focus', onReturn);
    document.addEventListener('visibilitychange', onReturn);
    ask();
    return () => {
      window.clearInterval(timer);
      window.removeEventListener('focus', onReturn);
      document.removeEventListener('visibilitychange', onReturn);
      stopTabs();
      forgetTime();
      const { access } = useHrDoor.getState();
      leave();
      // Outside HR nothing locks what it has loaded. Before the answer it is not known whether that matters.
      if (access ? access.applies : !isAnswered) forgetHrData(queryClient);
    };
  }, [queryClient]);
}
