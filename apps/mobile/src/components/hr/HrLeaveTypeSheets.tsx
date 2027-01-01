import { HrActionSheet } from '@/components/hr/HrActionSheet';
import { HrFormSheet } from '@/components/hr/HrForm';
import { HrTypeNameFields } from '@/components/hr/HrRulesFields';
import { showToast } from '@/components/Toast';
import type { HrSender } from '@/hooks/use-hr-answers';
import { useHrForm } from '@/hooks/use-hr-form';
import type { HrRequest } from '@/lib/hr/answer-request';
import { namesWrong } from '@/lib/hr/leave-form';
import { takeBackRulesRequest, updateTypeRequest } from '@/lib/hr/leave-requests';
import { archiveTitle, takeBackText, TYPE_WORDS } from '@/lib/hr/leave-type-text';
import type { LeaveTypeFull, LeaveVersion } from '@/lib/hr/leave-types';
import { STILL_SENDING } from '@/lib/hr/save-problem';

/** The windows over the list of leave types. Each keeps the type it was opened with. */
export type TypeAsking = { what: 'RENAME' | 'ARCHIVE'; type: LeaveTypeFull } | { what: 'TAKE_BACK'; type: LeaveTypeFull; rules: LeaveVersion };
type Props = {
  asking: TypeAsking;
  /** The type as it is now, for "Reload". */
  read: (type: LeaveTypeFull) => Promise<LeaveTypeFull>;
  sender: HrSender;
  onClose: () => void;
};

export function HrLeaveTypeSheet({ asking, read, sender, onClose }: Props) {
  const { type } = asking;
  const shared = { danger: true, busy: sender.isBusy(type.id), onClose };
  const send = async (request: HrRequest) => {
    const sent = await sender.send<unknown>([type.id], request);
    return sent && { problem: null };
  };
  if (asking.what === 'TAKE_BACK') {
    const { rules } = asking;
    return <HrActionSheet {...shared} {...TYPE_WORDS.TAKE_BACK} about={type.name} follows={[takeBackText(type, rules)]} save={() => send(takeBackRulesRequest(type, rules.id))} />;
  }
  if (asking.what === 'RENAME') return <RenameSheet type={type} read={read} sender={sender} onClose={onClose} />;
  const { label, done, follows } = TYPE_WORDS.ARCHIVE;
  return <HrActionSheet {...shared} title={archiveTitle(type)} about={type.name} follows={[follows]} label={label} done={done} save={() => send(updateTypeRequest(type, { archived: true }))} />;
}

const namesOf = (type: LeaveTypeFull) => ({ type, name: type.name, shortName: type.shortName });

function RenameSheet({ type: openedWith, read, sender, onClose }: Omit<Props, 'asking'> & { type: LeaveTypeFull }) {
  const form = useHrForm({ start: namesOf(openedWith), isTakenOnce: true, read: async () => namesOf(await read(openedWith)), fields: ['name', 'shortName'] });
  const { type, name, shortName } = form.values;
  const { title, subtitle, done } = TYPE_WORDS.RENAME;

  async function save() {
    const isSaved = await form.submit(namesWrong({ name, shortName }), async () => {
      const sent = await sender.send<unknown>([type.id], updateTypeRequest(type, { name: name.trim(), shortName: shortName.trim() }));
      if (!sent) return STILL_SENDING;
    });
    if (!isSaved) return;
    showToast(done);
    onClose();
  }

  return (
    <HrFormSheet title={title} subtitle={subtitle} form={form} label="Save" onSave={() => void save()} onClose={onClose}>
      <HrTypeNameFields name={name} shortName={shortName} errors={form.problem.fields} onChange={form.set} />
    </HrFormSheet>
  );
}
