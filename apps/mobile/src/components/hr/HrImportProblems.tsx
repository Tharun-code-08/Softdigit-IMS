import { useState } from 'react';
import { View } from 'react-native';
import { FilterChips } from '@/components/FilterChips';
import { HrItem, HrSection, HrStatus, HrText } from '@/components/hr/HrParts';
import { Button } from '@/components/ui';
import { problemLines, type CheckedFile } from '@/lib/hr/import-file';

/** So many at a time: a file can have a problem in every cell. */
const AT_ONCE = 25;

/** What is wrong in an Excel file, one line for each problem, in the order of the file. For hooks/use-hr-import. */
export function HrImportProblems({ checked: { rows, errors, warnings } }: { checked: CheckedFile }) {
  const [onlyErrors, setOnlyErrors] = useState(false);
  const [most, setMost] = useState(AT_ONCE);
  if (errors + warnings === 0) return null;
  const lines = problemLines(rows, onlyErrors);
  return (
    <View>
      {errors > 0 && warnings > 0 ? <FilterChips value={onlyErrors ? 'errors' : 'all'} onChange={(next) => setOnlyErrors(next === 'errors')} options={[{ value: 'all', label: 'All' }, { value: 'errors', label: 'Only errors' }]} /> : null}
      <HrSection title="Problems in the file">
        {lines.slice(0, most).map(({ id, kind, where, text }, index) => (
          <HrItem key={id} first={index === 0}>
            <HrStatus status={kind === 'ERROR' ? 'import-error' : 'import-warning'} />
            <HrText tone="muted">{where}</HrText>
            <HrText>{text}</HrText>
          </HrItem>
        ))}
        {lines.length > most ? <Button label={`Show more (${lines.length - most})`} variant="secondary" size="sm" onPress={() => setMost((now) => now + AT_ONCE)} /> : null}
      </HrSection>
    </View>
  );
}
