import { useState } from 'react';
import type { FullRun } from '@/hooks/use-payroll';
import { useMakePaymentFile, type PaymentFile, type RunPayment } from '@/hooks/use-run-payments';
import { Banner, Button, DetailList, DetailRow, TextLink } from '../../ui/basics';
import { CancelButton, Modal } from '../../ui/dialogs';
import { Checkbox, ChoiceCards, type Choice } from '../../ui/fields';
import { saveFile } from '../../ui/save-file';
import { people, rupees } from '../payroll-format';
import { isSaid, NotPaidTicks, SAY_FIRST } from './NotPaidTicks';
import { accountText, capital, fileText, isOtherAccount, named, refusalOf, savedNameOf, sumOf } from './payment-text';
import { useGone } from './use-gone';

type Format = 'xlsx' | 'csv';
const FORMATS: Choice<Format>[] = [{ value: 'xlsx', title: 'Excel' }, { value: 'csv', title: 'CSV', body: 'Do not open and save it in Excel: long account numbers change there.' }];
type Group = 'SHOWN' | 'HIDDEN';
type NotReady = { employeeId: string; name: string; text: string };
/** Who cannot stand in the file, as the server says it once it has opened the numbers. */
const notReadyIn = (error: unknown) => (error as { response?: { data?: { error?: { details?: { people?: NotReady[] } } } } }).response?.data?.error?.details?.people;

type FileProps = {
  run: FullRun;
  payments: RunPayment[];
  files: PaymentFile[];
  /** The files as they are now, with the new one once it is made. */
  filesNow: PaymentFile[];
  onMade: () => void;
  onClose: () => void;
  onOld: (sentence: string) => void;
};

/** Makes a bank file, and then shows what to compare at the bank. The people are those of the moment in which the window opened. */
export function FileDialog({ run, payments, files, filesNow, onMade, onClose, onOld }: FileProps) {
  const make = useMakePaymentFile(run.id);
  const gone = useGone();
  const isOwnRun = !!run.ownerOnly;
  const isMixed = !isOwnRun && payments.some(({ isHidden }) => isHidden) && payments.some(({ isHidden }) => !isHidden);
  const [group, setGroup] = useState<Group | ''>(isMixed ? '' : payments[0].isHidden ? 'HIDDEN' : 'SHOWN');
  const [format, setFormat] = useState<Format>('xlsx');
  const [said, setSaid] = useState<ReadonlySet<string>>(new Set());
  const [hasAsked, setHasAsked] = useState(false);
  const [failure, setFailure] = useState('');
  const [refused, setRefused] = useState<NotReady[]>([]);
  const [made, setMade] = useState<{ no: number; name: string; lines: RunPayment[] } | null>(null);

  const ofGroup = isMixed ? payments.filter(({ isHidden }) => group !== '' && isHidden === (group === 'HIDDEN')) : payments;
  const isWithout = ({ employee, problem, accountNow }: RunPayment) => problem !== null || !accountNow || refused.some(({ employeeId }) => employeeId === employee.id);
  const lines = ofGroup.filter((payment) => !isWithout(payment));
  const without = ofGroup.filter(isWithout).map(({ employee, problem }) => ({ id: employee.id, name: employee.name, text: problem ?? refused.find(({ employeeId }) => employeeId === employee.id)?.text ?? 'There is no bank account to use.' }));
  const toAsk = lines.filter((line) => line.other !== null || isOtherAccount(line));
  const own = isOwnRun || group === 'HIDDEN';
  const no = Math.max(0, ...files.filter((file) => file.own === own).map((file) => file.no)) + 1;
  const why = group === '' ? 'Choose the people first.' : lines.length === 0 ? 'Nobody can stand in the file.' : !isSaid(lines, said) ? SAY_FIRST : toAsk.length > 0 && !hasAsked ? 'Check the accounts first.' : '';

  async function submit() {
    setFailure('');
    const inFiles = new Set(lines.flatMap(({ fileId }) => fileId ?? []));
    try {
      const { file, name: given } = await make.mutateAsync({
        format, no, payments: lines.map(({ id, accountNow }) => ({ id, bankAccountId: accountNow!.id })), notPaidBy: [...said].filter((id) => inFiles.has(id)), expectedTotal: sumOf(lines),
      });
      const name = given ?? savedNameOf(run, { no, own, format });
      setMade({ no, name, lines });
      onMade();
      saveFile(file, name);
    } catch (error: unknown) {
      const { text, isOld } = refusalOf(error, 'No answer came. Look under Files whether it was made. A file that was made counts, also when you did not get it.');
      if (isOld || gone.current) { onOld(text); onClose(); return; }
      setRefused(notReadyIn(error) ?? []);
      setFailure(text);
    }
  }

  if (made) return <Compare {...made} own={own} files={filesNow} onClose={onClose} />;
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
          legend="People whose pay you hid need a file of their own" value={group} onChange={(chosen) => { setGroup(chosen); setSaid(new Set()); setHasAsked(false); }}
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
          <ul className="hr-sub list-disc space-y-1 pl-5">{toAsk.map((line) => (
            <li key={line.id}>
              <span className="font-semibold">{line.employee.name}:</span> {line.other}{isOtherAccount(line) && ` ${capital(fileText(files, line.fileId!))} pays to the account ${accountText(line.account!)}. This one pays to the account ${accountText(line.accountNow!)}.`}
            </li>
          ))}</ul>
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
function Compare({ no, name, lines, own, files, onClose }: { no: number; name: string; lines: RunPayment[]; own: boolean; files: PaymentFile[]; onClose: () => void }) {
  /** Not in the list: it could not be read again, so nobody knows how the others stand now. */
  const thisOne = files.find((file) => file.own === own && file.no === no);
  const others = files.filter((file) => file !== thisOne);
  /** Of the files before it those that hold somebody of this one, and those that somebody else is not paid by any more. */
  const same = [...new Set(lines.flatMap(({ inFiles }) => inFiles))];
  const old = others.filter(({ id, gone }) => gone > 0 && !same.includes(id));
  return (
    <Modal title={`${own ? 'Your own file' : 'File'} ${no} is made`} subtitle="Nobody is marked as paid by it." onClose={onClose} footer={<Button onClick={onClose}>Done</Button>}>
      {same.map((id) => (
        <Banner key={id} tone="warning" title={`Do not upload ${fileText(files, id)} any more.`} message={`${named(lines.filter(({ inFiles }) => inFiles.includes(id)).map(({ employee }) => employee.name))}: in that file too, and paid twice by both.`} />
      ))}
      {old.map(({ id }) => <Banner key={id} tone="warning" title={`Do not upload ${fileText(files, id)} any more.`} message="Somebody in it is not paid by it any more." />)}
      {/* Only when it is sure of each of them. A file with somebody hidden in it does not say how many people it has. */}
      {thisOne && others.length > 0 && same.length === 0 && others.every(({ people: count, gone }) => count !== null && gone === 0) && <Banner tone="info" title="Nobody of this file stands in another one." message="Each file pays other people, so each has to be uploaded once." />}
      <p className="hr-foot wrap-anywhere text-hr-muted">Saved as {name}</p>
      <p className="hr-body">Compare at the bank: {people(lines.length)}, {rupees(sumOf(lines))}</p>
      <DetailList className="max-h-60 overflow-y-auto">
        {lines.map(({ id, employee, amount, accountNow }) => <DetailRow key={id} label={employee.name}>{rupees(amount)}, ending {accountNow?.ending}</DetailRow>)}
      </DetailList>
      <p className="hr-foot text-hr-muted">When the bank has paid, record it here.</p>
    </Modal>
  );
}
