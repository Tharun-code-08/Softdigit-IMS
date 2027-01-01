import { HrDateField, HrTextField, HrYesNoField } from '@/components/hr/HrFields';
import { HrFormSheet } from '@/components/hr/HrForm';
import { NOT_KEPT } from '@/components/hr/HrNumberField';
import { HrPayYesSheet } from '@/components/hr/HrPayYesSheet';
import { HrWaitsNote } from '@/components/hr/HrWaitsNote';
import { showToast } from '@/components/Toast';
import type { HrSender } from '@/hooks/use-hr-answers';
import { useHrForm } from '@/hooks/use-hr-form';
import { ACCOUNT_FIELDS, ACCOUNT_WORDS, accountFormOf, accountProblems, accountRequest, accountSaved, accountText, accountWindow, BANK_WORDS, takeBackAccountRequest, type AccountForm } from '@/lib/hr/account-text';
import { companyToday } from '@/lib/hr/clock';
import { formatDate } from '@/lib/hr/dates';
import type { AccountLine, AccountWay, BankAccounts } from '@/lib/hr/employee-pay-types';
import { lastOpenDay as oneYearAfter } from '@/lib/hr/job-text';
import { STILL_SENDING } from '@/lib/hr/save-problem';

type Props = {
  person: { id: string; name: string };
  /** As they were when the window opened: a refusal loads the accounts again behind it. */
  accounts: BankAccounts;
  sender: HrSender;
  onClose: () => void;
};

/** Enters a bank account or a UPI ID from a day on, or says that there is none from then on. The server asks for the code. What is typed is nowhere but in this window. */
export function HrAccountSheet({ person, accounts, way, sender, onClose }: Props & { way: AccountWay }) {
  const today = companyToday();
  const form = useHrForm<AccountForm>({ start: accountFormOf(accounts, today), isTakenOnce: true, fields: ['from', ...ACCOUNT_FIELDS[way]] });
  const { values } = form;
  const { title, enter, none } = ACCOUNT_WORDS[way];
  const { canOnlyEnd, offersNone, waitsForOwner, dayHelp } = accountWindow(way, accounts, values);

  const save = () =>
    form.submit(accountProblems(way, values), async () => {
      const sent = await sender.send<BankAccounts>([person.id], accountRequest(person.id, way, values, accounts.version));
      if (!sent) return STILL_SENDING;
      showToast(accountSaved(way, values, accounts.version, sent.data));
      onClose();
    });

  return (
    <HrFormSheet title={canOnlyEnd ? `${none} from a day` : enter} subtitle={person.name} form={form} label="Save" disabled={form.changed !== null} onSave={() => void save()} onClose={onClose}>
      {waitsForOwner ? <HrWaitsNote what="account" /> : null}
      <HrDateField label="From" min={today} max={oneYearAfter(today)} hint={dayHelp} {...form.field('from')} />
      {offersNone ? <HrYesNoField label={`${none} from this day`} {...form.field('ends')} /> : null}
      {!values.ends && way === 'BANK' ? (
        <>
          <HrTextField label="Account holder" placeholder="Name on the account" maxLength={150} autoCapitalize="words" {...NOT_KEPT} {...form.field('holder')} />
          <HrTextField label="Account number" placeholder="Enter account number" keyboardType="number-pad" {...NOT_KEPT} {...form.field('account')} />
          <HrTextField label="IFSC code" placeholder="HDFC0000123" autoCapitalize="characters" {...NOT_KEPT} {...form.field('ifsc')} onChange={(ifsc) => form.set({ ifsc: ifsc.toUpperCase() })} />
        </>
      ) : null}
      {!values.ends && way === 'UPI' ? <HrTextField label={title} placeholder="name@bank" keyboardType="email-address" autoCapitalize="none" {...NOT_KEPT} {...form.field('upi')} /> : null}
    </HrFormSheet>
  );
}

/** An account that has not started, or its end: what counts until then goes on. */
export function HrTakeBackAccountSheet({ person, accounts: { version }, line, sender, onClose }: Props & { line: AccountLine }) {
  return (
    <HrPayYesSheet
      title={`Take back what starts on ${formatDate(line.from ?? '')}?`}
      about={person.name}
      follows={[accountText(line), BANK_WORDS.staysOut]}
      label="Take it back"
      danger
      done={BANK_WORDS.takenBack}
      request={takeBackAccountRequest(person.id, line, version)}
      sendAs={person.id}
      sender={sender}
      onClose={onClose}
    />
  );
}
