import { ScrollView, StyleSheet } from 'react-native';
import { router } from 'expo-router';
import { BusinessDetailsForm } from '@/components/BusinessDetailsForm';
import { showToast } from '@/components/Toast';
import { KeyboardAvoider, Screen } from '@/components/ui';
import { spacing } from '@/theme';

/** Settings › Business details: the name, GSTIN and address printed on bills. */
export default function BusinessDetailsScreen() {
  return (
    <Screen>
      <KeyboardAvoider>
        <ScrollView contentContainerStyle={styles.body} keyboardShouldPersistTaps="handled">
          <BusinessDetailsForm
            submitLabel="Save"
            onSaved={() => {
              showToast('Saved');
              router.back();
            }}
          />
        </ScrollView>
      </KeyboardAvoider>
    </Screen>
  );
}

const styles = StyleSheet.create({
  body: { gap: spacing.md, paddingBottom: spacing.xl },
});
