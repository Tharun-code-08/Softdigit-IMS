import { HrRow } from '@/components/hr/HrLinks';
import { HrFoldedRow } from '@/components/hr/HrList';
import { HrSection, HrText } from '@/components/hr/HrParts';
import { Button, EmptyState } from '@/components/ui';
import { formatDate } from '@/lib/hr/dates';
import { dayPart } from '@/lib/hr/employee-form';
import type { PayLine, StructureLine } from '@/lib/hr/employee-pay-types';
import { employeePath } from '@/lib/hr/hr-links';
import { foldedText, lineFacts, mayEnd, noPayslipText, PAY_WORDS } from '@/lib/hr/pay-line-form';
import { LINE_STATE } from '@/lib/hr/payroll-format';

/**
 * The pay lines of a person, each folded to what it pays: what is paid now, what is planned, and last the parts that have ended. Both
 * payrolls have them. `onEnd` is left out for whoever may not change them.
 */
export function HrPayLines<Line extends StructureLine & Partial<Pick<PayLine, 'reason' | 'by'>>>({ lines, name, textOf, hasNew, disabled, onEnd }: {
  lines: readonly Line[];
  name: string;
  textOf: (line: Line) => string;
  hasNew: boolean;
  disabled: boolean;
  onEnd?: (line: Line) => void;
}) {
  if (lines.length === 0) return <EmptyState icon="document-text-outline" title={PAY_WORDS.noLines} message={noPayslipText(name)} />;
  const verb = hasNew ? 'End' : 'Remove';
  return lines.map((line) => (
    <HrFoldedRow
      key={line.id}
      title={line.component.name}
      text={foldedText(line, textOf(line))}
      statuses={[LINE_STATE[line.state]]}
      facts={lineFacts(line).map(([label, value]) => ({ label, value }))}
    >
      {onEnd && mayEnd(line, hasNew) ? (
        <Button label={verb} variant="secondary" size="sm" fullWidth={false} disabled={disabled} accessibilityLabel={`${verb} ${line.component.name} from ${formatDate(dayPart(line.effectiveFrom))}`} onPress={() => onEnd(line)} />
      ) : null}
    </HrFoldedRow>
  ));
}

/** For somebody who is paid by the hour: what an amount means then, and where the pay basis is changed. */
export function HrPaidPerHour({ employeeId, title }: { employeeId: string; title: string }) {
  return (
    <HrSection title={title} warning>
      <HrText>{PAY_WORDS.noHours}</HrText>
      <HrRow title="Employee record" to={employeePath(employeeId)} />
    </HrSection>
  );
}
