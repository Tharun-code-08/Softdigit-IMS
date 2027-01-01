import { useState } from 'react';
import { DetailField } from '@/components/DetailField';
import { HrMoneyField, HrTextField, HrYesNoField } from '@/components/hr/HrFields';
import { HrFormSheet } from '@/components/hr/HrForm';
import { NOT_KEPT } from '@/components/hr/HrNumberField';
import { HrButtons, HrSection, HrText } from '@/components/hr/HrParts';
import { HrSheetText } from '@/components/hr/HrSheet';
import { SelectField } from '@/components/SelectField';
import { StaleNotice } from '@/components/StaleNotice';
import { showToast } from '@/components/Toast';
import { Button } from '@/components/ui';
import { useHrSender, type HrSender } from '@/hooks/use-hr-answers';
import { useHrForm } from '@/hooks/use-hr-form';
import { useReadSinceOpen } from '@/hooks/use-hr-pay-dues';
import { useBankSettings } from '@/hooks/use-hr-pay-setup';
import { usePayRights } from '@/hooks/use-hr-payroll';
import { getApiErrorMessage } from '@/lib/api-error';
import { accountHint, BANK_NOTES, BANK_TEST, BANK_WORDS, bankProblems, bankRequest, bankStart, connectionFacts, isOtherConnection, notReadyText, readyBanks, type BankForm, type BankSettings, type BankTest } from '@/lib/hr/bank-connection';
import { hrKeys } from '@/lib/hr/hr-keys';
import { NO_PROBLEM, STILL_SENDING } from '@/lib/hr/save-problem';

const BANK = 'bank';
const CHANGED = [hrKeys.payBank];

/** The bank from which salaries are paid. Only for the Owner, and nothing where the company does not have it. The website's BankConnectionCard. */
export function HrBankConnection() {
  const { isOwner } = usePayRights();
  const query = useBankSettings(isOwner);
  if (!isOwner) return null;
  if (query.data === undefined) return query.isError ? <StaleNotice message={getApiErrorMessage(query.error, 'Could not load the bank connection.')} onRetry={() => void query.refetch()} /> : null;
  return query.data ? <Connection settings={query.data} query={query} /> : null;
}

type BankQuery = ReturnType<typeof useBankSettings>;

function Connection({ settings, query }: { settings: BankSettings; query: BankQuery }) {
  const { connection } = settings;
  const { changes } = usePayRights();
  const sender = useHrSender(CHANGED);
  const [isEditing, setEditing] = useState(false);
  const [testing, setTesting] = useState(false);
  const [said, setSaid] = useState<BankTest | null>(null);
  const hasReady = readyBanks(settings).length > 0;
  const notReady = notReadyText(settings);

  async function test() {
    setSaid(null);
    setTesting(true);
    try {
      const sent = await sender.send<BankTest>([BANK], BANK_TEST);
      setSaid(sent?.data ?? null);
    } catch (error) {
      setSaid({ ok: false, message: getApiErrorMessage(error, BANK_WORDS.testFailed) });
    } finally {
      setTesting(false);
    }
  }

  return (
    <>
      <HrSection title={BANK_WORDS.title}>
        <HrText tone="muted">{BANK_WORDS.about}</HrText>
        {hasReady ? null : <HrText tone="strong">{BANK_WORDS.noneReady}</HrText>}
        {notReady ? <HrText tone="muted">{notReady}</HrText> : null}
        {connection ? connectionFacts(connection).map(({ label, value }) => <DetailField key={label} label={label} value={value} />) : null}
        {said ? <HrSheetText tone={said.ok ? 'info' : 'problem'}>{said.message}</HrSheetText> : null}
        {changes ? (
          <HrButtons>
            {connection ? <Button label="Test the connection" variant="secondary" size="sm" fullWidth={false} loading={testing} disabled={sender.busy} onPress={() => void test()} /> : null}
            {hasReady ? (
              <Button
                label={connection ? 'Change' : 'Connect a bank'}
                variant="secondary"
                size="sm"
                fullWidth={false}
                disabled={sender.busy}
                accessibilityLabel={connection ? 'Change the bank connection' : 'Connect a bank'}
                onPress={() => {
                  setSaid(null);
                  setEditing(true);
                }}
              />
            ) : null}
          </HrButtons>
        ) : null}
      </HrSection>
      {isEditing ? <ConnectSheet now={settings} query={query} sender={sender} onClose={() => setEditing(false)} /> : null}
    </>
  );
}

/** `now`: as the page has it, also while the window is open. */
function ConnectSheet({ now, query, sender, onClose }: { now: BankSettings; query: BankQuery; sender: HrSender; onClose: () => void }) {
  const [settings] = useState(now);
  const form = useHrForm<BankForm>({ start: bankStart(settings), isTakenOnce: true });
  const { isFresh, retry } = useReadSinceOpen(query);
  const { values } = form;
  const isOther = !form.sending && isOtherConnection(settings, now);

  async function save() {
    const isSaved = await form.submit(bankProblems(settings, values), async () => {
      const sent = await sender.send<BankSettings>([BANK], bankRequest(values));
      if (!sent) return STILL_SENDING;
    });
    if (!isSaved) return;
    showToast(BANK_WORDS.saved);
    onClose();
  }

  return (
    <HrFormSheet title={settings.connection ? 'Change the bank connection' : 'Connect a bank'} subtitle={BANK_WORDS.sealed} form={isOther ? { ...form, problem: NO_PROBLEM } : form} label="Save" disabled={sender.busy || isOther || !isFresh} endIsNew={isOther ? 'other' : ''} onSave={() => void save()} onClose={onClose}>
      <SelectField label="Bank" placeholder="Choose a bank" options={readyBanks(settings).map(({ code, name }) => ({ value: code, label: name }))} {...form.field('bank')} />
      <HrTextField label="Account number that pays" hint={accountHint(settings, values)} keyboardType="number-pad" maxLength={20} {...NOT_KEPT} {...form.field('account')} />
      <HrTextField label="IFSC" maxLength={11} autoCapitalize="characters" {...NOT_KEPT} {...form.field('ifsc')} />
      <HrMoneyField label={BANK_WORDS.limit} {...form.field('monthlyLimit')} />
      <HrYesNoField label={BANK_WORDS.isOn} {...form.field('isOn')} />
      {isOther ? <HrSheetText tone="warning">{form.unknown ? `${BANK_NOTES.changed} ${BANK_NOTES.mayBeOwn}` : BANK_NOTES.changed}</HrSheetText> : null}
      {retry ? <StaleNotice message="Could not look whether this is still so." onRetry={retry} /> : null}
    </HrFormSheet>
  );
}
