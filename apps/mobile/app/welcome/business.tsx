import { StyleSheet, View } from 'react-native';
import { router, type Href } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { BusinessDetailsForm } from '@/components/BusinessDetailsForm';
import { Button, Muted, Title } from '@/components/ui';
import { clearBusinessPending } from '@/lib/welcome';
import { spacing } from '@/theme';

/** Asked once, after a new owner's free trial starts. */
export default function BusinessScreen() {
  const insets = useSafeAreaInsets();
  const done = async () => {
    await clearBusinessPending();
    router.replace('/' as Href);
  };
  return (
    <BusinessDetailsForm
      submitLabel="Save and continue"
      onSaved={() => void done()}
      top={
        // No bar stands above this page.
        <View style={[styles.top, { paddingTop: insets.top + spacing.base }]}>
          <Title style={styles.center}>About your business</Title>
          <Muted style={styles.center}>A few details, and your workspace is ready. You can change them later in Settings.</Muted>
        </View>
      }
      below={<Button label="Skip for now" variant="ghost" onPress={() => void done()} />}
    />
  );
}

const styles = StyleSheet.create({
  top: { gap: spacing.sm, marginBottom: spacing.lg },
  center: { textAlign: 'center' },
});
