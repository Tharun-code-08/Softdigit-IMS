import { useState, type ReactNode } from 'react';
import { Ionicons } from '@expo/vector-icons';
import { Pressable, StyleSheet, View, type ColorValue, type StyleProp, type ViewStyle } from 'react-native';
import { CreateSheet } from '@/components/CreateSheet';
import { tabLabel } from '@/components/TabLabel';
import type { JobApp } from '@/lib/apps/jobs';
import { iconColor } from '@/lib/icon-color';
import { TAB_WORDS } from '@/lib/shell-words';
import { colors } from '@/theme';

/** The look of every bar of tabs: a plain ground with a thin line on top, and an icon with its name. Each main page draws its own bar on top (`AppBar`). */
export const tabBarOptions = {
  headerShown: false,
  tabBarActiveTintColor: colors.primaryText,
  tabBarInactiveTintColor: colors.muted,
  tabBarLabel: tabLabel,
  tabBarStyle: { backgroundColor: colors.card, borderTopColor: colors.border, borderTopWidth: StyleSheet.hairlineWidth, elevation: 0, shadowOpacity: 0 },
};

type Name = keyof typeof Ionicons.glyphMap;
/** `on`: while its tab is open. */
export const tabIcon = (on: Name, off: Name) =>
  function TabIcon({ color, size, focused }: { color: ColorValue; size: number; focused: boolean }) {
    return <Ionicons name={focused ? on : off} size={size} color={iconColor(color)} />;
  };

/** No place in the bar. Never beside a button of its own in the same options: the router refuses both together, and the whole bar with them. */
const HIDDEN = { href: null };
/** For a tab that stands there only for some. */
export const hiddenUnless = (isThere: boolean) => (isThere ? {} : HIDDEN);

/** The "+" in the middle of a bar, as the options of the tab "create": none for somebody who can make nothing. */
export const plusTab = (app: JobApp, hasJobs: boolean) => (hasJobs ? PLUS[app] : HIDDEN);

const plusOf = (app: JobApp) => ({
  title: TAB_WORDS.create,
  tabBarIcon: () => <PlusSign />,
  tabBarButton: ({ style, children }: { style?: StyleProp<ViewStyle>; children: ReactNode }) => <PlusButton app={app} style={style}>{children}</PlusButton>,
});
const PLUS = { inventory: plusOf('inventory'), accounting: plusOf('accounting') } satisfies Record<JobApp, unknown>;

/** As high as the icons beside it, as the bar has one height. What can be tapped is the whole place. */
const PlusSign = () => (
  <View style={styles.sign}>
    <Ionicons name="add" size={22} color={colors.onPrimary} />
  </View>
);

/** It opens the window over the page that is open, and never changes the tab. */
function PlusButton({ app, style, children }: { app: JobApp; style?: StyleProp<ViewStyle>; children: ReactNode }) {
  const [isOpen, setOpen] = useState(false);
  return (
    <>
      <Pressable onPress={() => setOpen(true)} style={({ pressed }) => [style, pressed && styles.pressed]} accessibilityRole="button" accessibilityLabel={TAB_WORDS.create} testID="tab-create">
        {children}
      </Pressable>
      <CreateSheet app={app} visible={isOpen} onClose={() => setOpen(false)} />
    </>
  );
}

const styles = StyleSheet.create({
  sign: { width: 28, height: 28, borderRadius: 14, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.primary },
  pressed: { opacity: 0.7 },
});
