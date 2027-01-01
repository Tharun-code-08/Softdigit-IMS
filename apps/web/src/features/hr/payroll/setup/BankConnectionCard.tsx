import { useEffect, useState } from 'react';
import { useBankSettings, useSaveBankConnection, useTestBankConnection, type BankConnection, type BankSettings } from '@/hooks/use-bank-pay';
import { showActionSuccess } from '@/lib/action-feedback';
import { getApiErrorMessage } from '@/lib/api-error';
import { isOwnerUser } from '@/lib/roles';
import { useAuthStore } from '@/store/authStore';
import { stampText } from '../../attendance/clock';
import { NO_PROBLEM, saveProblem } from '../../roster/save-problem';
import { Banner, Button, Card, CardTitle, DetailList, DetailRow, LoadProblem } from '../../ui/basics';
import { CancelButton, Modal } from '../../ui/dialogs';
import { Checkbox, SelectField, TextField } from '../../ui/fields';
import { inOneLine } from '../../job/job-text';
import { isUnanswered } from '../month/unanswered';
import { rupees } from '../payroll-format';

/** The bank from which salaries are paid. Only the Owner sees it, and only while it is switched on for the company. */
export function BankConnectionCard() {
  const isOwner = useAuthStore((s) => isOwnerUser(s.user));
  const query = useBankSettings(isOwner);
  if (!isOwner) return null;
  if (query.isError) return <LoadProblem what="bank connection" error={query.error} onRetry={() => void query.refetch()} />;
  return query.data ? <Settings settings={query.data} query={query} /> : null;
}

type Query = ReturnType<typeof useBankSettings>;
function Settings({ settings, query }: { settings: BankSettings; query: Query }) {
  const { banks, connection } = settings;
  const [isOpen, setOpen] = useState(false);
  const test = useTestBankConnection();
  const [said, setSaid] = useState<{ ok: boolean; message: string } | null>(null);
  const ready = banks.filter(({ isReady }) => isReady);
  const planned = banks.filter(({ isReady }) => !isReady).map(({ name }) => name);

  async function runTest() {
    setSaid(null);
    try {
      setSaid(await test.mutateAsync());
    } catch (error: unknown) {
      setSaid({ ok: false, message: getApiErrorMessage(error, 'The test did not go through. Try again.') });
    }
  }
  return (
    <Card aria-label="Bank for salaries">
      <CardTitle action={ready.length > 0 && <Button look="secondary" size="small" onClick={() => { setSaid(null); setOpen(true); }}>{connection ? 'Change' : 'Connect a bank'}</Button>}>Bank for salaries</CardTitle>
      <div className="hr-sub flex flex-col gap-3 border-t border-hr-pressed px-4 py-3">
        <p className="text-hr-muted">Pay salaries from your company's own bank account, from the page of a payroll run.</p>
        {ready.length === 0 && <p className="font-semibold">No bank can be connected yet. Use a bank file.</p>}
        {planned.length > 0 && <p className="text-hr-muted">Not ready yet: {inOneLine(planned)}.</p>}
        {connection && (
          <>
            <DetailList>
              <DetailRow label="Bank">{connection.name}</DetailRow>
              <DetailRow label="Paying account">ending {connection.accountEnding}, {connection.ifsc}</DetailRow>
              <DetailRow label="Most in one month">{rupees(connection.monthlyLimit)}</DetailRow>
              <DetailRow label="Status">{!connection.isOn ? 'Switched off' : connection.testedAt ? `Tested ${stampText(connection.testedAt)}` : 'Not tested yet'}</DetailRow>
            </DetailList>
            <div><Button look="secondary" size="small" busy={test.isPending && 'Testing'} onClick={() => void runTest()}>Test the connection</Button></div>
          </>
        )}
        {said && <Banner tone={said.ok ? 'info' : 'danger'} title={said.message} />}
      </div>
      {isOpen && <ConnectDialog now={settings} query={query} onClose={() => setOpen(false)} />}
    </Card>
  );
}

/** Reads the connection once more when the window opens. `isFresh`: that has been answered, and nothing newer is on its way. */
function useReadSinceOpen({ refetch, dataUpdatedAt, isFetching, isRefetchError }: Query): boolean {
  const [openedAt] = useState(Date.now);
  useEffect(() => void refetch(), [refetch]);
  return dataUpdatedAt >= openedAt && !isFetching && !isRefetchError;
}
/** The window is about the connection with which it was opened, and stops when there is another one now. A test changes nothing of it. */
function isOtherConnection(openedWith: BankConnection | null, now: BankConnection | null): boolean {
  const facts = (one: BankConnection | null) => JSON.stringify(one && [one.bank, one.accountEnding, one.ifsc, one.monthlyLimit, one.isOn]);
  return facts(openedWith) !== facts(now);
}

/** `now`: as the page has it, also while the window is open. */
function ConnectDialog({ now, query, onClose }: { now: BankSettings; query: Query; onClose: () => void }) {
  const save = useSaveBankConnection();
  const [{ banks: all, connection }] = useState(now);
  const banks = all.filter(({ isReady }) => isReady);
  const isFresh = useReadSinceOpen(query);
  /** A try got no answer, so what is stored now can be the own change. */
  const [isLost, setLost] = useState(false);
  const isOther = !save.isPending && isOtherConnection(connection, now.connection);
  const [bank, setBank] = useState(connection?.bank ?? (banks.length === 1 ? banks[0].code : ''));
  const [account, setAccount] = useState('');
  const [ifsc, setIfsc] = useState(connection?.ifsc ?? '');
  const [limit, setLimit] = useState(connection?.monthlyLimit ?? '');
  const [isOn, setOn] = useState(connection?.isOn ?? true);
  const [problem, setProblem] = useState(NO_PROBLEM);
  const keeps = connection?.bank === bank;

  async function submit() {
    const wrong = {
      ...(!bank && { bank: 'Choose the bank.' }), ...(!keeps && !account.trim() && { account: 'Type the account number.' }),
      ...(!ifsc.trim() && { ifsc: 'Type the IFSC.' }), ...(!(Number(limit) > 0) && { monthlyLimit: 'Type the most that may go out in one month.' }),
    };
    setProblem({ fields: wrong, window: '' });
    if (Object.keys(wrong).length > 0) return;
    try {
      await save.mutateAsync({ bank, account: account.trim() || undefined, ifsc: ifsc.trim().toUpperCase(), monthlyLimit: limit.trim(), isOn });
      showActionSuccess({ message: 'Saved. Test the connection before you pay.' });
      onClose();
    } catch (error: unknown) {
      if (isUnanswered(error)) setLost(true);
      setProblem(saveProblem(error, ['bank', 'account', 'ifsc', 'monthlyLimit']));
    }
  }
  return (
    <Modal
      title={connection ? 'Change the bank connection' : 'Connect a bank'}
      subtitle="The account is stored sealed. After a change of the account it has to be tested again."
      busy={save.isPending}
      onClose={onClose}
      onSubmit={() => void submit()}
      footer={<><CancelButton busy={save.isPending} onClick={onClose} /><Button type="submit" disabled={isOther || !isFresh} busy={save.isPending && 'Saving'}>Save</Button></>}
    >
      <SelectField label="Bank" placeholder="Choose a bank" value={bank} onChange={setBank} options={banks.map(({ code, name }) => ({ value: code, label: name }))} error={problem.fields.bank} />
      <TextField label="Account number that pays" autoComplete="off" inputMode="numeric" maxLength={20} helper={keeps ? `Leave empty to keep the account ending ${connection.accountEnding}.` : undefined} value={account} onChange={setAccount} error={problem.fields.account} />
      <TextField label="IFSC" autoComplete="off" maxLength={11} value={ifsc} onChange={setIfsc} error={problem.fields.ifsc} />
      <TextField label="Most that may go out in one month, in rupees" autoComplete="off" inputMode="decimal" value={limit} onChange={setLimit} error={problem.fields.monthlyLimit} />
      <Checkbox showLabel label="Pay salaries through this connection" checked={isOn} onChange={setOn} />
      {isOther && <Banner tone="warning" title="The bank connection is another one than when you opened this window. Close it and look at the connection again." message={isLost && 'That can be your own change, for which no answer came back.'} />}
      {problem.window && !isOther && <Banner tone="danger" title={problem.window} />}
      {query.isRefetchError && <LoadProblem what="newest version of the bank connection" error={query.error} onRetry={() => void query.refetch()} />}
    </Modal>
  );
}
