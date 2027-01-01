import { useState } from 'react';
import { View } from 'react-native';
import { HrChoiceField } from '@/components/hr/HrFields';
import { HrFormSheet } from '@/components/hr/HrForm';
import { HrText } from '@/components/hr/HrParts';
import { HrNotOffered, HrNotPaidTicks, HrPaidPeople } from '@/components/hr/HrPaymentParts';
import { usePaymentRefusal, type PaymentWindow } from '@/components/hr/HrPaymentSheets';
import { HrTick } from '@/components/hr/HrRunParts';
import { HrSheet, HrSheetText } from '@/components/hr/HrSheet';
import { Button } from '@/components/ui';
import { useHrFiles } from '@/hooks/use-hr-files';
import { useHrForm } from '@/hooks/use-hr-form';
import { useIsThere } from '@/hooks/use-is-there';
import { fetchHrFile } from '@/lib/hr/fetch-file';
import type { HrFile } from '@/lib/hr/file-kinds';
import { bankPath } from '@/lib/hr/hr-pages';
import { openHrAddress } from '@/lib/hr/open-page';
import { FILE_FORMATS, MAKING, notReadyIn, paymentFileRequest, type FileFormat } from '@/lib/hr/payment-requests';
import {
  besideFile, checkText, countText, fileName, filesOf, groupsOf, inNewFile, isSaid, named, nextFileNo, savedNameOf, toCheck, whyNoFile, type FileGroup, type MadeFile, type NotReady,
} from '@/lib/hr/payment-text';
import { people } from '@/lib/hr/payroll-format';
import type { PaymentFile, RunPayment } from '@/lib/hr/run-types';
import { STILL_SENDING } from '@/lib/hr/save-problem';
import { spacing } from '@/theme';

type Made = MadeFile & { file: HrFile };
type Props = PaymentWindow & {
  payments: readonly RunPayment[];
  /** The files as they are now, with the new one once the list is read after it. */
  filesNow: readonly PaymentFile[];
  /** That list is the newest one. */
  isRead: boolean;
  /** Nobody is ticked any more. */
  onMade: () => void;
};

/**
 * Makes a bank file of these people, shares it, and then shows what to compare at the bank. The server makes each file once and keeps no copy, so it
 * stays in the memory of this window until that is closed: whoever closed the share sheet by mistake can open it again.
 */
export function HrBankFileSheet({ filesNow, isRead, onMade, ...rest }: Props) {
  const files = useHrFiles();
  const [made, setMade] = useState<Made | null>(null);
  const [failure, setFailure] = useState('');
  const share = (file: HrFile) => {
    setFailure('');
    void files.share({ id: 'bank-file', make: async () => file, failed: 'The file could not be shared. It is made, so try to share it again.', onRefused: setFailure });
  };
  function take(next: Made) {
    setMade(next);
    onMade();
    share(next.file);
  }
  return made
    ? <Compare made={made} filesNow={filesNow} isRead={isRead} failure={failure} isSharing={files.making !== null} onShare={() => share(made.file)} onClose={rest.onClose} />
    : <MakeFile {...rest} onMade={take} />;
}

type Choosing = { group: FileGroup | ''; format: FileFormat; said: string[]; hasAsked: boolean };

function MakeFile({ run, payments, files, isOffered, sender, onNotice, onClose, onMade }: PaymentWindow & { payments: readonly RunPayment[]; onMade: (made: Made) => void }) {
  const isOwnRun = run.ownerOnly === true;
  const { isMixed, shown, hidden } = groupsOf(payments, isOwnRun);
  const form = useHrForm<Choosing>({ start: { group: '', format: 'xlsx', said: [], hasAsked: false }, isTakenOnce: true });
  const isThere = useIsThere();
  const refuse = usePaymentRefusal(MAKING, onNotice);
  const [refused, setRefused] = useState<readonly NotReady[]>([]);
  const { format, said, hasAsked } = form.values;
  const group = isMixed ? form.values.group : null;

  const { lines, without } = inNewFile(payments, { group, refused });
  const leaving = filesOf(lines);
  const check = toCheck(lines);
  const own = isOwnRun || group === 'HIDDEN' || (group === null && hidden > 0);
  const no = nextFileNo(files, own);
  const why = whyNoFile({ group, lines, isSaid: isSaid(leaving, said), hasAsked });

  const make = () =>
    form.submit({}, async () => {
      try {
        const asked = paymentFileRequest(run.id, { format, no, lines, files: leaving, otherwise: savedNameOf(run, { no, own, format }) });
        const done = await sender.around([run.id], () => fetchHrFile(asked));
        if (!done) return STILL_SENDING;
        if (isThere()) onMade({ no, own, lines, file: done.data });
        // It counts all the same, and there is no second way to it.
        else onNotice(`${own ? 'Your own file' : 'File'} ${no} was made, but its window was closed before it came. Nobody has it, so make another one.`);
      } catch (error) {
        // Whoever the server has ruled out before stays out.
        const notReady = notReadyIn(error);
        if (notReady.length > 0) setRefused((now) => [...now, ...notReady]);
        refuse(error);
        onClose();
      }
    });
  /** Another group has other accounts to check and other files to leave. */
  const choose = (next: FileGroup) => form.set({ group: next, said: [], hasAsked: false });
  function openAccount(employeeId: string) {
    onClose();
    openHrAddress(bankPath(employeeId));
  }

  return (
    <HrFormSheet title="Make a bank file" subtitle="Nobody is paid by it until you upload it at the bank." form={form} label="Make the file" disabled={!isOffered || sender.busy || why !== ''} onSave={() => void make()} onClose={onClose}>
      {isMixed ? (
        <HrChoiceField<FileGroup>
          label="People whose pay you hid need a file of their own"
          value={form.values.group}
          onChange={choose}
          choices={[{ value: 'SHOWN', title: `Everybody else (${shown})` }, { value: 'HIDDEN', title: `People whose pay you hid (${hidden})` }]}
        />
      ) : null}
      <HrChoiceField<FileFormat> label="Kind of file" choices={FILE_FORMATS} {...form.field('format')} />
      {lines.length > 0 ? <HrPaidPeople payments={lines} noteOf={accountNote} /> : null}
      {without.length > 0 ? (
        <View style={{ gap: spacing.xs }}>
          <HrText tone="strong">{`Not in the file: ${people(without.length)}`}</HrText>
          {without.map(({ employeeId, name, text }) => (
            <View key={employeeId}>
              <HrText>{text}</HrText>
              <Button label="Open the bank account" variant="ghost" size="sm" fullWidth={false} accessibilityLabel={`Open the bank account of ${name}`} onPress={() => openAccount(employeeId)} />
            </View>
          ))}
        </View>
      ) : null}
      {check.map((line) => <HrSheetText key={line.id} tone="warning">{`${line.employee.name}: ${checkText(line, files)}`}</HrSheetText>)}
      {check.length > 0 ? <HrTick label="I have checked these accounts with the people themselves" isOn={hasAsked} onChange={(isOn) => form.set({ hasAsked: isOn })} /> : null}
      <HrNotPaidTicks leaving={leaving} files={files} said={said} onSay={(next) => form.set({ said: next })} />
      <HrSheetText tone="info">This is a general file. No bank has given us its form yet, so your bank may want other columns. Check with it before you upload.</HrSheetText>
      {why ? <HrSheetText>{why}</HrSheetText> : null}
      <HrNotOffered isOffered={isOffered} />
    </HrFormSheet>
  );
}

const accountNote = ({ accountNow }: RunPayment) => (accountNow?.ending ? `ending ${accountNow.ending}` : undefined);

/** What stands in the file, to be compared with what the bank shows before somebody says yes there. */
function Compare({ made, filesNow, isRead, failure, isSharing, onShare, onClose }: { made: Made; filesNow: readonly PaymentFile[]; isRead: boolean; failure: string; isSharing: boolean; onShare: () => void; onClose: () => void }) {
  const { no, own, lines, file } = made;
  const { same, old, isApart } = besideFile(made, filesNow);
  return (
    <HrSheet
      title={`${own ? 'Your own file' : 'File'} ${no} is made`}
      subtitle="Nobody is marked as paid by it."
      endIsNew={failure}
      onClose={onClose}
      footer={
        <>
          <Button label="Share the file" icon="share-outline" variant="secondary" size="sm" loading={isSharing} onPress={onShare} />
          <Button label="Done" size="sm" onPress={onClose} />
        </>
      }
    >
      {same.map(({ id, names }) => <HrSheetText key={id} tone="warning">{`Do not upload ${fileName(filesNow, id)} any more. ${named(names)}: in that file too, and paid twice by both.`}</HrSheetText>)}
      {old.map((id) => <HrSheetText key={id} tone="warning">{`Do not upload ${fileName(filesNow, id)} any more. Somebody in it is not paid by it any more.`}</HrSheetText>)}
      {/* About the others only by the list that has this one too. */}
      {isRead && isApart ? <HrSheetText tone="info">Nobody of this file stands in another one. Each file pays other people, so each has to be uploaded once.</HrSheetText> : null}
      {isRead ? null : <HrSheetText>The list of files is read again. Look at it before you upload one.</HrSheetText>}
      <HrSheetText>{`It is called ${file.name}. The file cannot be got a second time, so share it before you close this window.`}</HrSheetText>
      <HrText tone="strong">{`Compare at the bank: ${countText(lines)}`}</HrText>
      <HrPaidPeople payments={lines} noteOf={accountNote} />
      <HrSheetText>When the bank has paid, record it here.</HrSheetText>
      {failure ? <HrSheetText tone="problem">{failure}</HrSheetText> : null}
    </HrSheet>
  );
}
