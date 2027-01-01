import { useCallback, useEffect, useRef } from 'react';
import { useNavigation } from 'expo-router';

/**
 * Whether the person is still on the screen that asked: not left, and not behind another screen or tab. A save that
 * lands later must not move them then. Ask right before navigating, not while rendering. The function never changes.
 */
export function useScreenOpen(): () => boolean {
  const navigation = useNavigation();
  const latest = useRef(navigation);
  latest.current = navigation;
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  // A tab switch leaves the screen mounted: `isFocused` answers for the navigators above it too.
  return useCallback(() => mounted.current && latest.current.isFocused(), []);
}
