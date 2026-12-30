import { useState } from 'react';
import { useBankSettings, useSaveBankConnection, useTestBankConnection, type BankSettings } from '@/hooks/use-bank-pay';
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
import { rupees } from '../payroll-format';

/** The bank from which salaries are paid. Only the Owner sees it, and only while it is switched on for the company. */
export function BankConnectionCard() {
  const isOwner = useAuthStore((s) => isOwnerUser(s.user));
  const query = useBankSettings(isOwner);
  if (!isOwner) return null;
  if (query.isError) return <LoadProblem what="bank connection" error={query.error} onRetry={() => void query.refetch()} />;
  return query.data ? <Settings settings={query.data} /> : null;
}

function Settings({ settings: { banks, connection } }: { settings: BankSettings }) {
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
      {isOpen && <ConnectDialog banks={ready} connection={connection} onClose={() => setOpen(false)} />}
    </Card>
  );
}

function ConnectDialog({ banks, connection, onClose }: { banks: BankSettings['banks']; connection: BankSettings['connection']; onClose: () => void }) {
  const save = useSaveBankConnection();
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
      footer={<><CancelButton busy={save.isPending} onClick={onClose} /><Button type="submit" busy={save.isPending && 'Saving'}>Save</Button></>}
    >
      <SelectField label="Bank" placeholder="Choose a bank" value={bank} onChange={setBank} options={banks.map(({ code, name }) => ({ value: code, label: name }))} error={problem.fields.bank} />
      <TextField label="Account number that pays" autoComplete="off" inputMode="numeric" maxLength={20} helper={keeps ? `Leave empty to keep the account ending ${connection.accountEnding}.` : undefined} value={account} onChange={setAccount} error={problem.fields.account} />
      <TextField label="IFSC" autoComplete="off" maxLength={11} value={ifsc} onChange={setIfsc} error={problem.fields.ifsc} />
      <TextField label="Most that may go out in one month, in rupees" autoComplete="off" inputMode="decimal" value={limit} onChange={setLimit} error={problem.fields.monthlyLimit} />
      <Checkbox showLabel label="Pay salaries through this connection" checked={isOn} onChange={setOn} />
      {problem.window && <Banner tone="danger" title={problem.window} />}
    </Modal>
  );
}
