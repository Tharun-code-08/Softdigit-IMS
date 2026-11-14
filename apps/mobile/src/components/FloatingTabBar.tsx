import { Pressable, StyleSheet, Text, View } from 'react-native';
import type { ComponentProps } from 'react';
import type { Tabs } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { colors, isDark, radius, spacing } from '@/theme';
import { haptics } from '@/lib/haptics';

/**
 * Floating pill tab bar: brand surface, the active tab as a light pill with
 * its label, the others as icons. It sits in its own strip at the bottom (not
 * over the content), so lists never hide rows behind it.
 */
/** Props expo-router passes to a custom tab bar (typed through its own Tabs). */
export type TabBarProps = Parameters<NonNullable<ComponentProps<typeof Tabs>['tabBar']>>[0];

export function FloatingTabBar({ state, descriptors, navigation }: TabBarProps) {
  const insets = useSafeAreaInsets();
  return (
    <View style={[styles.strip, { paddingBottom: Math.max(insets.bottom, spacing.sm) }]}>
      <View style={styles.bar} accessibilityRole="tablist">
        {state.routes.map((route: { key: string; name: string; params?: object }, index: number) => {
          const { options } = descriptors[route.key];
          // expo-router hides tabs with `href: null` this way.
          const itemStyle = options.tabBarItemStyle as { display?: string } | undefined;
          if (itemStyle?.display === 'none') return null;
          const focused = state.index === index;
          const label = typeof options.title === 'string' ? options.title : route.name;
          const badge = options.tabBarBadge;
          const icon = options.tabBarIcon?.({
            focused,
            color: focused ? colors.primary : 'rgba(255,255,255,0.78)',
            size: 22,
          });

          const onPress = () => {
            const event = navigation.emit({ type: 'tabPress', target: route.key, canPreventDefault: true });
            if (!focused && !event.defaultPrevented) {
              haptics.tap();
              navigation.navigate(route.name, route.params);
            }
          };

          return (
            <Pressable
              key={route.key}
              onPress={onPress}
              onLongPress={() => navigation.emit({ type: 'tabLongPress', target: route.key })}
              style={({ pressed }) => [styles.item, focused && styles.itemActive, pressed && !focused && styles.itemPressed]}
              accessibilityRole="tab"
              accessibilityState={{ selected: focused }}
              accessibilityLabel={badge ? `${label}, ${badge} unread` : label}
            >
              <View>
                {icon}
                {badge != null ? (
                  <View style={styles.badge}>
                    <Text style={styles.badgeText}>{typeof badge === 'number' && badge > 99 ? '99+' : String(badge)}</Text>
                  </View>
                ) : null}
              </View>
              {focused ? (
                <Text style={styles.activeLabel} numberOfLines={1}>
                  {label}
                </Text>
              ) : null}
            </Pressable>
          );
        })}
      </View>
    </View>
  );
}

const BAR_BG = isDark ? '#1D1F45' : colors.primary;

const styles = StyleSheet.create({
  strip: { backgroundColor: colors.bg, paddingHorizontal: spacing.base, paddingTop: spacing.sm },
  bar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    backgroundColor: BAR_BG,
    borderRadius: radius.full,
    padding: 6,
    borderWidth: isDark ? 1 : 0,
    borderColor: '#2E3170',
    elevation: 8,
    shadowColor: colors.shadow,
    shadowOpacity: 0.18,
    shadowRadius: 12,
    shadowOffset: { width: 0, height: 4 },
  },
  item: {
    height: 48,
    minWidth: 48,
    borderRadius: radius.full,
    alignItems: 'center',
    justifyContent: 'center',
    flexDirection: 'row',
    paddingHorizontal: spacing.md,
    gap: 6,
  },
  itemActive: { backgroundColor: '#FFFFFF', paddingHorizontal: spacing.base },
  itemPressed: { backgroundColor: 'rgba(255,255,255,0.12)' },
  activeLabel: { color: colors.primary, fontSize: 13, fontWeight: '700', maxWidth: 110 },
  badge: {
    position: 'absolute',
    top: -6,
    right: -10,
    minWidth: 18,
    height: 18,
    borderRadius: 9,
    paddingHorizontal: 4,
    backgroundColor: colors.dangerSolid,
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 2,
    borderColor: BAR_BG,
  },
  badgeText: { color: '#FFFFFF', fontSize: 10, fontWeight: '700' },
});
