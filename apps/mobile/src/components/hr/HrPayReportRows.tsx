import { View } from 'react-native';
import { HrAmountLine } from '@/components/hr/HrAmounts';
import { HrFold } from '@/components/hr/HrFold';
import { HrButtons } from '@/components/hr/HrParts';
import { Button } from '@/components/ui';
import { hrRouteFor } from '@/lib/hr/hr-links';
import { payslipsPath } from '@/lib/hr/hr-pages';
import { openHrAddress } from '@/lib/hr/open-page';
import { costAbout, costLines, PAY_REPORT_WORDS, registerAbout, registerLines, shopOf, type AmountLine } from '@/lib/hr/pay-report-text';
import type { Register, RegisterRow, ShopCost } from '@/lib/hr/pay-report-types';
import { rupees } from '@/lib/hr/payroll-format';

/** One line of each report about pay. The wide tables of the website: what matters most, and after a tap all of it. */

const Lines = ({ lines }: { lines: readonly AmountLine[] }) => lines.map(({ key, label, amount }) => <HrAmountLine key={key} label={label} amount={amount} />);

/** One payslip. `isRange`: there is more than one month, so the row says which one. */
export function HrRegisterRow({ row, columns, isRange }: { row: RegisterRow; columns: Register['columns']; isRange: boolean }) {
  const { name, employeeId, gross, deductions, net } = row;
  const { earnings, deductions: taken } = registerLines(row, columns);
  const words = PAY_REPORT_WORDS.totals;
  const to = payslipsPath(employeeId);
  return (
    <HrFold title={name} summary={`${registerAbout(row, isRange)}\n${words.net.label} ${rupees(net)}, ${words.gross.label.toLowerCase()} ${rupees(gross)}`}>
      <View>
        <Lines lines={earnings} />
        <HrAmountLine label={words.gross.label} amount={rupees(gross)} isTotal />
        <Lines lines={taken} />
        <HrAmountLine label={words.deductions.label} amount={rupees(deductions)} isTotal />
        <HrAmountLine label={words.net.label} amount={rupees(net)} isTotal />
      </View>
      <HrButtons>
        <Button label={hrRouteFor(to) ? 'Open the payslips' : 'Open the payslips, on the website'} variant="secondary" size="sm" fullWidth={false} accessibilityLabel={`Open the payslips of ${name}`} onPress={() => openHrAddress(to)} />
      </HrButtons>
    </HrFold>
  );
}

/** What one shop costs. `rows`: every shop, which say whether anything was taken back. */
export function HrCostRow({ row, rows }: { row: ShopCost; rows: readonly ShopCost[] }) {
  const cost = rupees(row.total);
  const { label } = PAY_REPORT_WORDS.cost;
  return (
    <HrFold title={shopOf(row)} summary={`${costAbout(row)}\n${label} ${cost}`}>
      <View>
        <Lines lines={costLines(row, rows)} />
        <HrAmountLine label={label} amount={cost} isTotal />
      </View>
    </HrFold>
  );
}
