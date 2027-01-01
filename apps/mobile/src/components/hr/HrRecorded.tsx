import type { Href } from 'expo-router';
import { HrSheetText } from '@/components/hr/HrSheet';
import { Button } from '@/components/ui';
import { otherPage, recordedName, recordedText, type TakesText } from '@/lib/hr/leave-record';
import type { RecordedLine } from '@/lib/hr/leave-types';
import { NOT_DONE } from '@/lib/hr/save-problem';

/** What recording leave takes from one person, or why it is not possible, with the way to what is there already. `isOfMany`: it stands in a list. */
export function HrRecorded({ line, about, isOfMany = false, onOpenLeave }: { line: RecordedLine | undefined; about: TakesText; isOfMany?: boolean; onOpenLeave: (page: Href) => void }) {
  const other = line && otherPage(line);
  return (
    <>
      <HrSheetText tone={!line?.ok ? 'problem' : isOfMany ? 'plain' : 'info'}>{line ? recordedText(line, about) : NOT_DONE}</HrSheetText>
      {line && other ? <Button label={other.label} variant="secondary" size="sm" fullWidth={false} accessibilityLabel={`${other.label} of ${recordedName(line)}`} onPress={() => onOpenLeave(other.href)} /> : null}
    </>
  );
}
