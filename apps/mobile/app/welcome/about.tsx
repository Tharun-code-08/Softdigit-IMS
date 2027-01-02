import { useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { router, type Href } from 'expo-router';
import { Button, Muted, Screen, Subtitle, Title, colors } from '@/components/ui';
import { AppLogo } from '@/components/AppLogo';
import { saveWelcomeAnswers } from '@/lib/welcome';
import { BUSINESS_SIZES, JOB_ROLES, type WelcomeAnswers } from '@/lib/welcome-rules';
import { setupRoute } from '@/lib/auth/start-route';
import { getApiErrorMessage } from '@/lib/api-error';
import { useAuthStore } from '@/store/authStore';
import { radius, spacing, typography } from '@/theme';

function Chips<T extends string>({ options, value, onChange, label }: {
  options: readonly { value: T; label: string }[];
  value: T | undefined;
  onChange: (v: T | undefined) => void;
  label: string;
}) {
  return (
    <View style={styles.chips} accessibilityRole="radiogroup" accessibilityLabel={label}>
      {options.map((o) => {
        const selected = value === o.value;
        return (
          <Pressable
            key={o.value}
            onPress={() => onChange(selected ? undefined : o.value)}
            style={[styles.chip, selected && styles.chipSelected]}
            accessibilityRole="radio"
            accessibilityState={{ checked: selected }}
          >
            <Text style={[styles.chipText, selected && styles.chipTextSelected]}>{o.label}</Text>
          </Pressable>
        );
      })}
    </View>
  );
}

/** Sign-up set-up, step 1 (mobile roadmap P6): two optional questions, or skip. */
export default function AboutYouScreen() {
  const firstName = useAuthStore((s) => s.user?.name?.split(/\s+/)[0] ?? '');
  const [answers, setAnswers] = useState<WelcomeAnswers>({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function save(values: WelcomeAnswers) {
    setBusy(true);
    setError(null);
    try {
      await saveWelcomeAnswers(values);
      router.replace(setupRoute(useAuthStore.getState().user?.onboardingStage) as Href);
    } catch (err) {
      setError(getApiErrorMessage(err, 'Could not save. Try again.'));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Screen isBare>
      <ScrollView contentContainerStyle={styles.body}>
        <View style={styles.brand}>
          <AppLogo height={48} />
        </View>
        <Title style={styles.center}>{firstName ? `Welcome, ${firstName}` : 'Welcome'}</Title>
        <Muted style={styles.center}>Two quick questions so we can set things up for you. Both are optional.</Muted>

        <Subtitle>Your role</Subtitle>
        <Chips label="Your role" options={JOB_ROLES} value={answers.jobRole as never} onChange={(jobRole) => setAnswers((a) => ({ ...a, jobRole }))} />

        <Subtitle>Size of your business</Subtitle>
        <Chips label="Size of your business" options={BUSINESS_SIZES} value={answers.businessSize as never} onChange={(businessSize) => setAnswers((a) => ({ ...a, businessSize }))} />

        {error ? <Text style={styles.error} accessibilityRole="alert">{error}</Text> : null}
        <Button label="Continue" size="lg" onPress={() => void save(answers)} loading={busy} />
        <Button label="Skip" variant="ghost" onPress={() => void save({})} disabled={busy} />
        <Button label="Delete my account" variant="ghost" onPress={() => router.push('/welcome/delete-account' as Href)} />
      </ScrollView>
    </Screen>
  );
}

const styles = StyleSheet.create({
  body: { gap: spacing.md, paddingBottom: spacing.xl },
  brand: { alignItems: 'center', marginTop: spacing.lg },
  center: { textAlign: 'center' },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm },
  chip: { paddingHorizontal: spacing.md, minHeight: 48, justifyContent: 'center', borderRadius: radius.lg, borderWidth: 1, borderColor: colors.fieldBorder, backgroundColor: colors.card },
  chipSelected: { borderColor: colors.primary, backgroundColor: colors.primary },
  chipText: { color: colors.text, fontSize: typography.size.base },
  chipTextSelected: { color: colors.onPrimary, fontWeight: '600' },
  error: { color: colors.danger, fontSize: typography.size.base, textAlign: 'center' },
});
