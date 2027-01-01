import { useState } from 'react';
import { ActivityIndicator, StyleSheet } from 'react-native';
import { router, type Href } from 'expo-router';
import { confirmAction } from '@/components/ConfirmSheet';
import { DetailField } from '@/components/DetailField';
import { HrFileBox } from '@/components/hr/HrFileField';
import { HrImportProblems } from '@/components/hr/HrImportProblems';
import { HrButtons, HrLocked, HrSection, HrText } from '@/components/hr/HrParts';
import { HrNewPayroll } from '@/components/hr/HrPayrollGate';
import { HrPayScroll } from '@/components/hr/HrPayScroll';
import { HrSheetText } from '@/components/hr/HrSheet';
import { Button, Screen } from '@/components/ui';
import { useHrSender } from '@/hooks/use-hr-answers';
import { useHrImport } from '@/hooks/use-hr-import';
import { useAskedMonth, usePayRights } from '@/hooks/use-hr-payroll';
import { PAYROLL_CHANGES } from '@/lib/hr/hr-keys';
import { hrRouteFor } from '@/lib/hr/hr-links';
import { openingPath } from '@/lib/hr/hr-pages';
import { openHrAddress } from '@/lib/hr/open-page';
import type { PaySetup } from '@/lib/hr/pay-types';
import { checkedTitle, importAbout, saveQuestion, savedText, templateText, TOTALS_IMPORT as WORDS, type CheckedTotals, type SavedTotals } from '@/lib/hr/totals-import';
import { colors } from '@/theme';

/** The opening totals of many people from Excel: the template, the file, its problems row by row, and the save. */
export default function HrPayOpeningImportScreen() {
  return (
    <Screen style={styles.screen}>
      <HrNewPayroll page="openingImport">{(setup) => <Loaded setup={setup} />}</HrNewPayroll>
    </Screen>
  );
}

/** Another month is another list: what was checked for the one before is gone with it, such as after a start meanwhile. */
function Loaded({ setup: { firstMonth, month: suggested } }: { setup: PaySetup }) {
  const { asked } = useAskedMonth(firstMonth);
  const [suggestedFirst] = useState(suggested);
  const month = firstMonth ?? (asked || suggestedFirst);
  return <Import key={month} month={month} asked={asked} />;
}

function Import({ month, asked }: { month: string; asked: string }) {
  const sender = useHrSender(PAYROLL_CHANGES);
  const { readOnly } = usePayRights();
  const { file, checked, problem, changed, saved, busy, gettingTemplate, template, choose, save, another } = useHrImport<CheckedTotals, SavedTotals>({ path: WORDS.path, about: { firstMonth: month }, templateName: `opening-totals-${month}`, sender });
  // The question stands over the page, and a second tap would put another one in its place.
  const [asking, setAsking] = useState(false);

  async function askToSave(people: number) {
    setAsking(true);
    const isSure = await confirmAction({ ...saveQuestion(people), cancelLabel: 'Go back', icon: 'cloud-upload-outline' });
    setAsking(false);
    if (isSure) await save();
  }
  function openTotals() {
    const address = openingPath({ month: asked || undefined });
    const route = hrRouteFor(address);
    if (route) router.dismissTo(route as Href);
    else openHrAddress(address);
  }

  if (saved) {
    return (
      <HrPayScroll>
        <HrSection title={savedText(saved).title}>
          <HrText>{savedText(saved).body}</HrText>
          <HrButtons>
            <Button label="Import another file" variant="secondary" size="sm" fullWidth={false} onPress={another} />
            <Button label="Open the opening totals" size="sm" fullWidth={false} onPress={openTotals} />
          </HrButtons>
        </HrSection>
      </HrPayScroll>
    );
  }
  return (
    <HrPayScroll>
      <HrText tone="muted">{importAbout(month)}</HrText>
      {readOnly ? <HrLocked>Your workspace is read-only, so nothing can be imported.</HrLocked> : null}
      <HrSection title="1. Fill in the template">
        <HrText tone="muted">{templateText(month)}</HrText>
        <HrButtons><Button label="Download the template" icon="download-outline" variant="secondary" size="sm" fullWidth={false} loading={gettingTemplate} onPress={() => void template()} /></HrButtons>
      </HrSection>
      <HrSection title="2. Choose the file">
        <HrFileBox label="Excel file" file={file} hint={WORDS.file} error={checked ? undefined : problem || undefined} busy={readOnly || busy !== null} sources={[{ label: file ? 'Choose another file' : 'Choose the file', icon: 'document-outline', onPress: () => void choose() }]} />
      </HrSection>
      {busy === 'checking' ? (
        <>
          <ActivityIndicator color={colors.primary} />
          <HrText tone="muted">Checking every row…</HrText>
        </>
      ) : null}
      {checked ? (
        <>
          {changed ? <HrSheetText tone="info">{`${WORDS.changedTitle}. ${WORDS.changed}`}</HrSheetText> : null}
          <HrSection title={checkedTitle(checked)} warning={checked.errors > 0}>
            <DetailField label="People in the file" value={checked.people} />
            <DetailField label="New amounts" value={checked.changed} />
            <DetailField label="Errors" value={checked.errors} />
            <DetailField label="Warnings" value={checked.warnings} />
            {checked.errors > 0 ? <HrText>{WORDS.correct}</HrText> : null}
            {checked.errors === 0 && checked.warnings > 0 ? <HrText>{WORDS.warnings}</HrText> : null}
            {/* Of a save that failed: of a file there is no result then. */}
            {problem ? <HrSheetText tone="problem">{problem}</HrSheetText> : null}
            {checked.errors === 0 && !readOnly ? <Button label="Save all" size="sm" loading={busy === 'saving'} disabled={asking || busy !== null} onPress={() => void askToSave(checked.people)} /> : null}
          </HrSection>
          <HrImportProblems key={checked.checked} checked={checked} />
        </>
      ) : null}
    </HrPayScroll>
  );
}

const styles = StyleSheet.create({
  screen: { paddingBottom: 0 },
});
