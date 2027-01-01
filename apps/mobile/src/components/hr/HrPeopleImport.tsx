import { useState } from 'react';
import { ActivityIndicator, StyleSheet, View } from 'react-native';
import { router } from 'expo-router';
import { HrFileBox } from '@/components/hr/HrFileField';
import { HrImportProblems } from '@/components/hr/HrImportProblems';
import { HrButtons, HrSection, HrText } from '@/components/hr/HrParts';
import { HrSheet, HrSheetText } from '@/components/hr/HrSheet';
import { Button, KpiTile } from '@/components/ui';
import { useHrSender } from '@/hooks/use-hr-answers';
import { STAFF_CHANGED } from '@/hooks/use-hr-employees';
import { useHrImport } from '@/hooks/use-hr-import';
import { useLoginsOn } from '@/hooks/use-hr-logins';
import { employeesPage } from '@/lib/hr/hr-pages';
import { MOST_IN_FILE } from '@/lib/hr/import-file';
import { people } from '@/lib/hr/payroll-format';
import { checkedTitle, departmentsNote, departmentsToo, IMPORT_TEXT as TEXT, savedText, savedTitle, type CheckedPeople, type SavedPeople } from '@/lib/hr/people-import';
import { colors, spacing } from '@/theme';

/** Adding new people from Excel: the template, the file, its problems row by row, and the save. The website's ImportPage. */
export function HrPeopleImport() {
  const sender = useHrSender(STAFF_CHANGED);
  const canInvite = useLoginsOn(true).data === true;
  const { file, checked, problem, changed, saved, busy, gettingTemplate, template, choose, save, another } = useHrImport<CheckedPeople, SavedPeople>({ path: '/employee-import', templateName: 'new-employees', sender });
  const [asking, setAsking] = useState(false);

  // Whatever came of it stands on the page below. A second quick tap does not close the window while the first one is under way.
  async function saveAll() {
    if (await save()) setAsking(false);
  }

  if (saved) {
    return (
      <HrSection title={savedTitle(saved)}>
        <HrText>{savedText(saved, canInvite)}</HrText>
        <HrButtons>
          <Button label="Import another file" variant="secondary" size="sm" fullWidth={false} onPress={another} />
          <Button label="Open the list" size="sm" fullWidth={false} onPress={() => router.dismissTo(employeesPage)} />
        </HrButtons>
      </HrSection>
    );
  }

  const note = checked && departmentsNote(checked);
  const too = checked && departmentsToo(checked);
  return (
    <>
      <HrText tone="muted">{TEXT.intro}</HrText>
      <HrSection title="1. Fill in the template">
        <HrText>{`One row for each person, up to ${MOST_IN_FILE}. ${TEXT.template}`}</HrText>
        <HrButtons><Button label="Download the template" icon="download-outline" variant="secondary" size="sm" fullWidth={false} loading={gettingTemplate} onPress={() => void template()} /></HrButtons>
      </HrSection>
      <HrSection title="2. Choose the file">
        <HrFileBox label="Excel file" file={file} hint={TEXT.file} error={checked ? undefined : problem} busy={busy !== null} sources={[{ label: file ? 'Choose another file' : 'Choose a file', icon: 'document-outline', onPress: () => void choose() }]} />
        {busy === 'checking' ? (
          <View style={styles.checking}>
            <ActivityIndicator color={colors.primary} />
            <HrText tone="muted">Checking every row…</HrText>
          </View>
        ) : null}
      </HrSection>
      {checked ? (
        <>
          <View style={styles.tiles}>
            <KpiTile label="People" value={checked.people} icon="people-outline" caption="in the file" />
            <KpiTile label="Errors" value={checked.errors} icon="close-circle-outline" tone={checked.errors > 0 ? 'danger' : 'default'} caption={checked.errors > 0 ? 'to correct first' : 'nothing to correct'} />
            <KpiTile label="Warnings" value={checked.warnings} icon="warning-outline" tone={checked.warnings > 0 ? 'warning' : 'default'} caption="do not stop the import" />
            <KpiTile label="New departments" value={checked.newDepartments.length} icon="add-circle-outline" tone="default" caption="added when you save" />
          </View>
          {changed ? <HrSection title={TEXT.changedTitle}><HrText>{TEXT.changed}</HrText></HrSection> : null}
          <HrSection title={checkedTitle(checked)} warning={checked.errors > 0}>
            {checked.errors > 0 ? <HrText>{TEXT.correct}</HrText> : checked.warnings > 0 ? <HrText>{TEXT.warnings}</HrText> : null}
            {/* Of a save that failed: of a file there is no result then. */}
            {problem ? <HrSheetText tone="problem">{problem}</HrSheetText> : null}
            {checked.errors === 0 ? <HrButtons><Button label="Save all" icon="checkmark-outline" size="sm" fullWidth={false} disabled={busy !== null} onPress={() => setAsking(true)} /></HrButtons> : null}
          </HrSection>
          {note ? <HrText tone="muted">{note}</HrText> : null}
          <HrImportProblems key={checked.checked} checked={checked} />
        </>
      ) : null}

      {asking && checked ? (
        <HrSheet
          title={`Add ${people(checked.people)}?`}
          busy={busy === 'saving'}
          onClose={() => setAsking(false)}
          footer={
            <>
              <Button label="Go back" variant="secondary" size="sm" disabled={busy === 'saving'} onPress={() => setAsking(false)} />
              <Button label="Add them" size="sm" loading={busy === 'saving'} onPress={() => void saveAll()} />
            </>
          }
        >
          {too ? <HrSheetText>{too}</HrSheetText> : null}
          <HrSheetText>{TEXT.noUndo}</HrSheetText>
        </HrSheet>
      ) : null}
    </>
  );
}

const styles = StyleSheet.create({
  checking: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  tiles: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.md },
});
