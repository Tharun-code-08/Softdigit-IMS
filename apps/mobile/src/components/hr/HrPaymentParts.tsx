import { useState } from 'react';
import { View } from 'react-native';
import { HrAmountLine } from '@/components/hr/HrAmounts';
import { HrMoneyAccountField } from '@/components/hr/HrPayFields';
import { HrTick } from '@/components/hr/HrRunParts';
import { HrSheetText } from '@/components/hr/HrSheet';
import { Button } from '@/components/ui';
import type { HrRunMoney } from '@/hooks/use-hr-run-money';
import { fileName, namesApart, noEntryText, notPaidText, togetherOf } from '@/lib/hr/payment-text';
import { people, rupees } from '@/lib/hr/payroll-format';
import type { FullRun, PaymentFile, RunPayment } from '@/lib/hr/run-types';

/** What the windows about payments have in common. */

const AT_FIRST = 5;
const MORE = 50;
/** Who it is about, each with the amount, and what they come to. `noteOf`: below a name, such as the account. */
export function HrPaidPeople({ payments, noteOf }: { payments: readonly RunPayment[]; noteOf?: (payment: RunPayment) => string | undefined }) {
  const [most, setMost] = useState(AT_FIRST);
  const shown = payments.slice(0, most);
  const names = namesApart(shown.map(({ employee }) => employee), payments.map(({ employee }) => employee));
  const more = payments.length - most;
  return (
    <View>
      {shown.map((payment, at) => <HrAmountLine key={payment.id} label={names[at]} amount={rupees(payment.amount)} note={noteOf?.(payment)} />)}
      {more > 0 ? <Button label={`Show ${Math.min(more, MORE)} more`} variant="ghost" size="sm" fullWidth={false} onPress={() => setMost((now) => now + MORE)} /> : null}
      <HrAmountLine label={`Together, ${people(payments.length)}`} amount={rupees(togetherOf(payments))} isTotal />
    </View>
  );
}

/** Why the button of a window is off while the newest list could not be read, or this person may not do it any more. */
export const HrNotOffered = ({ isOffered }: { isOffered: boolean }) => (isOffered ? null : <HrSheetText tone="problem">This cannot be done by the list that is on the page now. Go back and load it again first.</HrSheetText>);

/** One tick for each bank file that these people leave (`filesOf`). Nobody leaves a file without it. */
export function HrNotPaidTicks({ leaving, files, said, onSay }: { leaving: readonly { id: string; names: string[] }[]; files: readonly Pick<PaymentFile, 'id' | 'no' | 'own'>[]; said: readonly string[]; onSay: (said: string[]) => void }) {
  return leaving.map(({ id, names }) => (
    <HrTick key={id} label={notPaidText(names, fileName(files, id))} isOn={said.includes(id)} onChange={(isOn) => onSay(isOn ? [...said, id] : said.filter((one) => one !== id))} />
  ));
}

/** The account of the books for payments of a run (hooks/use-hr-run-money). `isHidden`: some of the pay is hidden from others. */
export function HrRunMoneyField({ money: { account, needsWord, isUnpaidThere, setUnpaidThere }, run, label, isHidden, error }: { money: HrRunMoney; run: FullRun; label: 'Paid from' | 'Came to'; isHidden: boolean; error?: string }) {
  return (
    <>
      <HrMoneyAccountField account={account} label={label} error={error} />
      {account.isAsked && isHidden ? <HrSheetText tone="warning">Everybody who can open the books sees this amount, but no name.</HrSheetText> : null}
      {needsWord && label === 'Paid from' ? (
        <>
          <HrTick label="The unpaid salaries stand in the books already, under Net Salary Payable." isOn={isUnpaidThere} onChange={setUnpaidThere} />
          <HrSheetText>{noEntryText(run, account.startsOn)}</HrSheetText>
        </>
      ) : null}
    </>
  );
}
