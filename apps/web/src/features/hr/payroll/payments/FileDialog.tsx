import { useState } from 'react';
import { useMakePaymentFile, type PaymentFile, type RunPayment } from '@/hooks/use-run-payments';
import { Banner, Button, DetailList, DetailRow, TextLink } from '../../ui/basics';
import { CancelButton, Modal } from '../../ui/dialogs';
import { Checkbox, ChoiceCards, type Choice } from '../../ui/fields';
import { saveFile } from '../../ui/save-file';
import { people, rupees } from '../payroll-format';
import { isSaid, NotPaidTicks, SAY_FIRST } from './NotPaidTicks';
import { refusalOf, sumOf } from './payment-text';

type Format = 'xlsx' | 'csv';
const FORMATS: Choice<Format>[] = [{ value: 'xlsx', title: 'Excel' }, { value: 'csv', title: 'CSV', body: 'Do not open and save it in Excel: long account numbers change there.' }];
type Group = 'SHOWN' | 'HIDDEN';
type NotReady = { employeeId: string; name: string; text: string };
/** Who cannot stand in the file, as the server says it once it has opened the numbers. */
const notReadyIn = (error: unknown) => (error as { response?: { data?: { error?: { details?: { people?: NotReady[] } } } } }).response?.data?.error?.details?.people;

type FileProps = {
  runId: string;
  /** The whole run is the Owner's own. */
  isOwnRun: boolean;
  payments: RunPayment[];
  files: PaymentFile[];
  onMade: () => void;
  onClose: () => void;
  onOld: (sentence: string) => void;
};

/** Makes a bank file, and then shows what to compare at the bank. The people are those of the moment in which the window opened. */
export function FileDialog({ runId, isOwnRun, payments, files, onMade, onClose, onOld }: FileProps) {
  const make = useMakePaymentFile(runId);
  const isMixed = !isOwnRun && payments.some(({ isHidden }) => isHidden) && payments.some(({ isHidden }) => !isHidden);
  const [group, setGroup] = useState<Group | ''>(isMixed ? '' : payments[0].isHidden ? 'HIDDEN' : 'SHOWN');
  const [format, setFormat] = useState<Format>('xlsx');
  const [said, setSaid] = useState<ReadonlySet<string>>(new Set());
  const [hasAsked, setHasAsked] = useState(false);
  const [failure, setFailure] = useState('');
  const [refused, setRefused] = useState<NotReady[]>([]);
  const [made, setMade] = useState<{ no: number; lines: RunPayment[] } | null>(null);

  const ofGroup = isMixed ? payments.filter(({ isHidden }) => group !== '' && isHidden === (group === 'HIDDEN')) : payments;
  const isWithout = ({ employee, problem, account }: RunPayment) => problem !== null || !account || refused.some(({ employeeId }) => employeeId === employee.id);
  const lines = ofGroup.filter((payment) => !isWithout(payment));
  const without = ofGroup.filter(isWithout).map(({ employee, problem }) => ({ id: employee.id, name: employee.name, text: problem ?? refused.find(({ employeeId }) => employeeId === employee.id)?.text ?? 'There is no bank account to use.' }));
  const toAsk = lines.filter(({ other }) => other !== null);
  const own = isOwnRun || group === 'HIDDEN';
  const no = Math.max(0, ...files.filter((file) => file.own === own).map((file) => file.no)) + 1;
  const why = group === '' ? 'Choose the people first.' : lines.length === 0 ? 'Nobody can stand in the file.' : !isSaid(lines, said) ? SAY_FIRST : toAsk.length > 0 && !hasAsked ? 'Check the accounts first.' : '';

  async function submit() {
    setFailure('');
    const inFiles = new Set(lines.flatMap(({ fileId }) => fileId ?? []));
    try {
      const { file, name } = await make.mutateAsync({
        format, no, payments: lines.map(({ id, account }) => ({ id, bankAccountId: account!.id })), notPaidBy: [...said].filter((id) => inFiles.has(id)), expectedTotal: sumOf(lines),
      });
      setMade({ no, lines });
      onMade();
      saveFile(file, name);
    } catch (error: unknown) {
      const { text, isOld } = refusalOf(error, 'No answer came. Look under Files whether it was made. A file that was made counts, also when you did not get it.');
      if (isOld) { onOld(text); onClose(); return; }
      setRefused(notReadyIn(error) ?? []);
      setFailure(text);
    }
  }

  if (made) return <Compare {...made} own={own} onClose={onClose} />;
  return (
    <Modal
      title="Make a bank file"
      subtitle="Nobody is paid by it until you upload it at the bank."
      busy={make.isPending}
      onClose={onClose}
      onSubmit={() => void submit()}
      footer={<><CancelButton busy={make.isPending} onClick={onClose} /><Button type="submit" disabled={why !== ''} busy={make.isPending && 'Making it'}>Make the file</Button></>}
    >
      {isMixed && (
        <ChoiceCards<Group | ''>
          legend="People whose pay you hid need a file of their own" value={group} onChange={(chosen) => { setGroup(chosen); setSaid(new Set()); }}
          choices={[{ value: 'SHOWN', title: `Everybody else (${payments.filter(({ isHidden }) => !isHidden).length})` }, { value: 'HIDDEN', title: `People whose pay you hid (${payments.filter(({ isHidden }) => isHidden).length})` }]}
        />
      )}
      <ChoiceCards legend="Kind of file" quietLegend value={format} onChange={setFormat} choices={FORMATS} />
      <DetailList><DetailRow label="People">{lines.length}</DetailRow><DetailRow label="Together">{rupees(sumOf(lines))}</DetailRow></DetailList>
      {without.length > 0 && (
        <section>
          <h3 className="hr-headline mb-3">Not in the file: {people(without.length)}</h3>
          <ul className="hr-sub list-disc space-y-1 pl-5">
            {without.map(({ id, name, text }) => <li key={id}>{text} <TextLink to={`/hr/employees/${id}?tab=bank`} target="_blank" rel="noreferrer" aria-label={`Open the bank account of ${name} in a new tab`}>Open</TextLink></li>)}
          </ul>
        </section>
      )}
      {toAsk.length > 0 && (
        <>
          <ul className="hr-sub list-disc space-y-1 pl-5">{toAsk.map(({ id, employee, other }) => <li key={id}><span className="font-semibold">{employee.name}:</span> {other}</li>)}</ul>
          <Checkbox showLabel label="I have checked these accounts with the people themselves" checked={hasAsked} onChange={setHasAsked} />
        </>
      )}
      <NotPaidTicks payments={lines} files={files} said={said} onSay={setSaid} />
      <Banner tone="info" title="This is a general file" message="No bank has given us its form yet, so your bank may want other columns. Check with it before you upload." />
      {failure && <Banner tone="danger" title={failure} />}
      {why && <p className="hr-foot text-hr-muted">{why}</p>}
    </Modal>
  );
}

/** What stands in the file, to be compared with what the bank shows before somebody says yes there. */
function Compare({ no, lines, own, onClose }: { no: number; lines: RunPayment[]; own: boolean; onClose: () => void }) {
  return (
    <Modal title={`${own ? 'Your own file' : 'File'} ${no} is made`} subtitle="Nobody is marked as paid by it." onClose={onClose} footer={<Button onClick={onClose}>Done</Button>}>
      {no > 1 && <Banner tone="warning" title={`This is file ${no}. Do not upload both.`} message="Somebody who stands in two files is paid twice." />}
      <p className="hr-body">Compare at the bank: {people(lines.length)}, {rupees(sumOf(lines))}</p>
      <DetailList className="max-h-60 overflow-y-auto">
        {lines.map(({ id, employee, amount, account }) => <DetailRow key={id} label={employee.name}>{rupees(amount)}, ending {account?.ending}</DetailRow>)}
      </DetailList>
      <p className="hr-foot text-hr-muted">When the bank has paid, record it here.</p>
    </Modal>
  );
}
