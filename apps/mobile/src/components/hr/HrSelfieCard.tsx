import { StyleSheet } from 'react-native';
import { HrPunchPhoto } from '@/components/hr/HrPunchPhoto';
import { HrStatuses, HrText } from '@/components/hr/HrParts';
import { Card } from '@/components/ui';
import { isPhotoComing, markStatus, punchStatus } from '@/lib/hr/day-text';
import { selfieTime, type Selfie } from '@/lib/hr/selfie-check';
import { spacing } from '@/theme';

/** One check-in or check-out with a photo. The photo opens only with the button, and the server records each time. */
export function HrSelfieCard({ selfie, onRefused }: { selfie: Selfie; onRefused: (about: string, problem: string) => void }) {
  const { row, punch } = selfie;
  const at = selfieTime(selfie);
  return (
    <Card style={styles.card}>
      <HrText tone="strong">{row.name}</HrText>
      <HrText tone="muted">{`${at} · ${row.shop?.name ?? 'No shop'}`}</HrText>
      <HrStatuses statuses={[punchStatus(punch), ...punch.marks.map(markStatus)]} />
      {punch.photo === 'HERE' ? <HrPunchPhoto punch={punch} about={`${row.name}, ${at}`} onRefused={onRefused} /> : null}
      {isPhotoComing(punch) ? <HrText tone="muted">Photo still to come</HrText> : null}
    </Card>
  );
}

const styles = StyleSheet.create({ card: { gap: spacing.sm, marginBottom: 0 } });
