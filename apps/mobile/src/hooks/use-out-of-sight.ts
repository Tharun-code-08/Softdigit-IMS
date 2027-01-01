import { useEffect, useRef } from 'react';
import { AppState } from 'react-native';
import { lockShowing } from '@/lib/auth/app-lock-rules';
import { isLocked, useLockStore } from '@/store/lockStore';

/** Whether the app is in front and open. Asked before something that needed a code is shown, as its answer can take a while. */
export const isInSight = (): boolean => AppState.currentState !== 'background' && !isLocked();

/**
 * For what was opened with a code and is in one component only, such as a full number: `forget` is called when the app goes to the
 * background and when it locks, so that it has to be opened again. Another page in front is up to the component.
 */
export function useForgetOutOfSight(forget: () => void): void {
  const latest = useRef(forget);
  latest.current = forget;
  useEffect(() => {
    const subscription = AppState.addEventListener('change', (state) => {
      if (state === 'background') latest.current();
    });
    const stop = useLockStore.subscribe((state) => {
      if (lockShowing(state)) latest.current();
    });
    return () => {
      subscription.remove();
      stop();
    };
  }, []);
}
