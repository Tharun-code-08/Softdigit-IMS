import { createContext, useContext } from 'react';
import type { NativeStackNavigationOptions } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { colors } from '@/theme';

/** Whether a bar stands above the pages (components/BarAbove). It has the room for the clock of the phone then, and the pages leave none. */
export const HasBarAbove = createContext(false);

/** So much a page without a bar on top of the phone's own keeps free above itself. Only for pages: a window covers the whole screen, and takes `useSafeAreaInsets`. */
export function usePageTop(): number {
  const { top } = useSafeAreaInsets();
  return useContext(HasBarAbove) ? 0 : top;
}

const HEADER: NativeStackNavigationOptions = { headerStyle: { backgroundColor: colors.card }, headerTintColor: colors.text };
/** The bar on top measures the clock of the phone itself, wherever it stands, and would leave room for it a second time. */
const BELOW_A_BAR: NativeStackNavigationOptions = { unstable_nativeProps: { headerConfig: { disableTopInsetApplication: true } } };
const HEADER_BELOW_A_BAR: NativeStackNavigationOptions = { ...HEADER, ...BELOW_A_BAR };

/** The `screenOptions` of every `Stack` with pages that have a bar on top. */
export const useHeaderOptions = (): NativeStackNavigationOptions => (useContext(HasBarAbove) ? HEADER_BELOW_A_BAR : HEADER);
/** The same for the stack around all of them, which has no bar on top but for a few pages. */
export const useBelowBar = (): NativeStackNavigationOptions | null => (useContext(HasBarAbove) ? BELOW_A_BAR : null);
