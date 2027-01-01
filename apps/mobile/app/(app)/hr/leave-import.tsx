import { useState } from 'react';
import { ActivityIndicator, ScrollView, StyleSheet } from 'react-native';
import { router, type Href } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { confirmAction } from '@/components/ConfirmSheet';
import { DetailField } from '@/components/DetailField';
import { HrFileBox } from '@/components/hr/HrFileField';
import { HrImportProblems } from '@/components/hr/HrImportProblems';
import { HrLeaveStarted, type LeaveStart } from '@/components/hr/HrLeaveSwitch';
import { HrButtons, HrLocked, HrSection, HrText } from '@/components/hr/HrParts';
import { HrSheetText } from '@/components/hr/HrSheet';
import { Button, Screen } from '@/components/ui';
import { useHrSender } from '@/hooks/use-hr-answers';
import { useHrImport } from '@/hooks/use-hr-import';
import { useReadOnlyPlan } from '@/hooks/use-plan';
import type { CheckedFile } from '@/lib/hr/import-file';
import { LEAVE_CHANGES } from '@/lib/hr/leave-requests';
import { openingText } from '@/lib/hr/leave-text';
import { canSaveText, IMPORT_WORDS, notYetText, saveQuestion, savedText, type SavedOpening } from '@/lib/hr/opening-import';
import { colors, spacing } from '@/theme';

/** What everybody has left when leave starts here, from Excel: the template, the file, its problems row by row, and the save. */
export default function HrLeaveImportScreen() {
  return (
    <Screen style={styles.screen}>
      <HrLeaveStarted>{(start) => <Import start={start} />}</HrLeaveStarted>
    </Screen>
  );
}

function Import({ start: { from, yearStart } }: { start: LeaveStart }) {
  const sender = useHrSender(LEAVE_CHANGES);
  const readOnly = useReadOnlyPlan();
  const insets = useSafeAreaInsets();
  const { file, checked, problem, changed, saved, busy, gettingTemplate, template, choose, save, another } = useHrImport<CheckedFile, SavedOpening>({ path: '/hr-leave/opening', templateName: `opening-balances-${from}`, sender });
  // The question stands over the page, and a second tap would put another one in its place.
  const [asking, setAsking] = useState(false);

  async function askToSave(people: number) {
    setAsking(true);
    const isSure = await confirmAction({ ...saveQuestion(people), cancelLabel: 'Go back', icon: 'cloud-upload-outline' });
    setAsking(false);
    if (isSure) await save();
  }

  return (
    <ScrollView contentContainerStyle={[styles.content, { paddingBottom: insets.bottom + spacing.xl }]}>
      {saved ? (
        <HrSection title={savedText(saved).title}>
          <HrText>{savedText(saved).body}</HrText>
          <HrButtons>
            <Button label="Import another file" variant="secondary" size="sm" fullWidth={false} onPress={another} />
            <Button label="Open the balances" size="sm" fullWidth={false} onPress={() => router.dismissTo('/hr/leave-balances' as Href)} />
          </HrButtons>
        </HrSection>
      ) : (
        <>
          <HrText tone="muted">{openingText('each person', from, yearStart)}</HrText>
          {readOnly ? <HrLocked>Your workspace is read-only, so nothing can be imported.</HrLocked> : null}
          <HrSection title="1. Fill in the template">
            <HrText tone="muted">{IMPORT_WORDS.template}</HrText>
            <Button label="Download the template" icon="download-outline" variant="secondary" size="sm" fullWidth={false} loading={gettingTemplate} onPress={() => void template()} />
          </HrSection>
          <HrSection title="2. Choose the file">
            <HrFileBox label="Excel file" file={file} hint={IMPORT_WORDS.file} error={problem || undefined} busy={readOnly || busy !== null} sources={[{ label: file ? 'Choose another file' : 'Choose a file', icon: 'document-outline', onPress: () => void choose() }]} />
          </HrSection>
          {busy === 'checking' ? (
            <>
              <ActivityIndicator color={colors.primary} />
              <HrText tone="muted">Checking every row…</HrText>
            </>
          ) : null}
          {checked ? (
            <>
              {changed ? <HrSheetText tone="info">{IMPORT_WORDS.changed}</HrSheetText> : null}
              <HrSection title={checked.errors > 0 ? notYetText(checked.errors) : canSaveText(checked.people)} warning={checked.errors > 0}>
                <DetailField label="People in the file" value={checked.people} />
                <DetailField label="Errors" value={checked.errors} />
                <DetailField label="Warnings" value={checked.warnings} />
                {checked.errors > 0 ? <HrText>{IMPORT_WORDS.correct}</HrText> : null}
                {checked.errors === 0 && checked.warnings > 0 ? <HrText>{IMPORT_WORDS.warnings}</HrText> : null}
                {checked.errors === 0 && !readOnly ? <Button label="Save all" size="sm" loading={busy === 'saving'} disabled={asking || busy !== null} onPress={() => void askToSave(checked.people)} /> : null}
              </HrSection>
              <HrImportProblems key={checked.checked} checked={checked} />
            </>
          ) : null}
        </>
      )}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  screen: { padding: 0 },
  content: { padding: spacing.base, gap: spacing.md },
});
