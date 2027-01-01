import { StyleSheet, View } from 'react-native';
import { HrButtons } from '@/components/hr/HrParts';
import { HrSheetText } from '@/components/hr/HrSheet';
import { Button } from '@/components/ui';
import { fileIdOf, type PayslipAsked, type PayslipFiles } from '@/hooks/use-hr-payslips';
import { spacing } from '@/theme';

/** What can be done with the PDF of one payslip, and below it why it did not work. `files`: of `usePayslipFiles`, one for the whole page. `about`: for a screen reader, where several stand on the page. */
export function HrPayslipButtons({ files: { busy, problem, openPayslip, sharePayslip }, asked, about }: { files: PayslipFiles; asked: PayslipAsked; about?: string }) {
  const nameOf = (label: string) => (about ? `${label}: ${about}` : undefined);
  const [open, share, sign] = ['Open the PDF', 'Share the PDF', 'Share with lines to sign'];
  return (
    <View style={styles.all}>
      <HrButtons>
        <Button label={open} icon="document-text-outline" variant="secondary" size="sm" fullWidth={false} disabled={busy} accessibilityLabel={nameOf(open)} onPress={() => void openPayslip(asked)} />
        <Button label={share} icon="share-outline" variant="secondary" size="sm" fullWidth={false} disabled={busy} accessibilityLabel={nameOf(share)} onPress={() => void sharePayslip(asked)} />
        <Button label={sign} icon="create-outline" variant="secondary" size="sm" fullWidth={false} disabled={busy} accessibilityLabel={nameOf(sign)} onPress={() => void sharePayslip(asked, true)} />
      </HrButtons>
      {problem?.of === fileIdOf(asked) ? <HrSheetText tone="problem">{problem.text}</HrSheetText> : null}
    </View>
  );
}

const styles = StyleSheet.create({
  // A line of its own among other buttons.
  all: { flexBasis: '100%', gap: spacing.sm },
});
