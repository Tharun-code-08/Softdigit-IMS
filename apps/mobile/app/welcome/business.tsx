import { ScrollView, StyleSheet } from 'react-native';
import { router, type Href } from 'expo-router';
import { BusinessDetailsForm } from '@/components/BusinessDetailsForm';
import { Button, KeyboardAvoider, Muted, Screen, Title } from '@/components/ui';
import { clearBusinessPending } from '@/lib/welcome';
import { spacing } from '@/theme';

const TEXT = {
  title: 'About your business',
  intro: 'A few details, and your workspace is ready. You can change them later in Settings.',
  save: 'Save and continue',
  skip: 'Skip for now',
};

/** Asked once, after a new owner's free trial starts. */
export default function BusinessScreen() {
  const done = async () => {
    await clearBusinessPending();
    router.replace('/' as Href);
  };
  return (
    <Screen>
      <KeyboardAvoider>
        <ScrollView contentContainerStyle={styles.body} keyboardShouldPersistTaps="handled">
          <Title style={styles.center}>{TEXT.title}</Title>
          <Muted style={styles.center}>{TEXT.intro}</Muted>
          <BusinessDetailsForm submitLabel={TEXT.save} onSaved={() => void done()} />
          <Button label={TEXT.skip} variant="ghost" onPress={() => void done()} />
        </ScrollView>
      </KeyboardAvoider>
    </Screen>
  );
}

const styles = StyleSheet.create({
  body: { gap: spacing.md, paddingVertical: spacing.xl },
  center: { textAlign: 'center' },
});
