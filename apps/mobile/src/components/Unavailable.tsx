import { StyleSheet, View } from 'react-native';
import { router, type Href } from 'expo-router';
import type { Ionicons } from '@expo/vector-icons';
import { Button, EmptyState, Screen } from '@/components/ui';
import { spacing } from '@/theme';

type Props = {
  icon?: keyof typeof Ionicons.glyphMap;
  title?: string;
  message: string;
  /** Where the way out leads; Home unless said otherwise. */
  exit?: { label: string; href: Href };
};

/** A page that cannot be shown here, with a way out of its own: the header above it may be gone. */
export function Unavailable({ icon = 'lock-closed-outline', title, message, exit = { label: 'Go to Home', href: '/(app)/(tabs)' as Href } }: Props) {
  return (
    <Screen style={styles.screen}>
      <EmptyState icon={icon} title={title} message={message} />
      <View style={styles.actions}>
        {router.canGoBack() ? <Button label="Back" variant="secondary" onPress={() => router.back()} /> : null}
        <Button label={exit.label} variant="ghost" onPress={() => router.replace(exit.href)} />
      </View>
    </Screen>
  );
}

/** The one screen for a section the office has switched off on the phone. */
export function NotOnThisPhone({ exit }: Pick<Props, 'exit'>) {
  return <Unavailable icon="phone-portrait-outline" message="Not available on the phone right now" exit={exit} />;
}

const styles = StyleSheet.create({
  screen: { justifyContent: 'center' },
  actions: { gap: spacing.sm },
});
