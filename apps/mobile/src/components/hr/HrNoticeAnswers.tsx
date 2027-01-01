import { StyleSheet, View } from 'react-native';
import { HrStatus, HrText } from '@/components/hr/HrParts';
import { Muted } from '@/components/ui';
import { answeredText, answerStatus, answerToDo, bankStatus, bankToDo } from '@/lib/hr/notice-text';
import type { NoticePerson } from '@/lib/hr/notice-types';
import { spacing } from '@/theme';

/**
 * What a person answered to the version in force and about the bank account, and which version they answered last. "Read" is what
 * they said, and it is never called consent. `title`: on a page that says of which day the notice is.
 */
export function HrNoticeAnswers({ person, title = 'Notice' }: { person: NoticePerson; title?: string }) {
  const toDo = answerToDo(person);
  const ofBank = bankToDo(person);
  return (
    <>
      <View style={styles.part}>
        <Muted>{title}</Muted>
        <HrStatus status={answerStatus(person)} />
        <HrText tone="muted">{answeredText(person)}</HrText>
        {toDo ? <HrText>{toDo}</HrText> : null}
      </View>
      <View style={styles.part}>
        <Muted>Bank account</Muted>
        <HrStatus status={bankStatus(person)} />
        {ofBank ? <HrText>{ofBank}</HrText> : null}
      </View>
    </>
  );
}

const styles = StyleSheet.create({ part: { alignItems: 'flex-start', gap: spacing.xs } });
