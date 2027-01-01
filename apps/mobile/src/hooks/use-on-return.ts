import { useEffect, useRef } from 'react';
import { AppState } from 'react-native';
import { useIsFocused } from 'expo-router';

/**
 * For what a page has in its own memory and in no query: `onReturn` is called when the page comes back to the front after another one, and when the
 * app does. Not when the page opens.
 */
export function useOnReturn(onReturn: () => void): void {
  const latest = useRef(onReturn);
  latest.current = onReturn;
  const isInFront = useIsFocused();
  const wasAway = useRef(false);
  useEffect(() => {
    if (!isInFront) {
      wasAway.current = true;
      return;
    }
    const comeBack = () => {
      if (!wasAway.current) return;
      wasAway.current = false;
      latest.current();
    };
    comeBack();
    const subscription = AppState.addEventListener('change', (state) => {
      if (state === 'background') wasAway.current = true;
      else if (state === 'active') comeBack();
    });
    return () => subscription.remove();
  }, [isInFront]);
}
