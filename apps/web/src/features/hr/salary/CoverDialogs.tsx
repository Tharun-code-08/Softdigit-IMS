import { useState } from 'react';
import { useSetEsi, useSetPf, type EmployeePay, type EsiDecision, type EsiKind, type OpenCover, type PfBase, type PfDecision, type PfKind } from '@/hooks/use-employee-pay';
import { companyToday } from '../payroll/payroll-format';
import { SetupWindow, useSetupForm } from '../payroll/setup/setup-window';
import { Note } from '../ui/basics';
import { ChoiceCards, SelectField, TextArea, type Option } from '../ui/fields';
import { ESI_CHOICES, esiKindIn, heldIn, PF_CHOICES, PF_CHOICES_ASKING_BEFORE, PF_SIDES } from './salary-text';

export type CoverDialogProps = {
  employeeId: string;
  name: string;
  pay: EmployeePay;
  /** The months that can be chosen, and the one that the page is about, or ''. */
  months: Option[];
  asked: string;
  onClose: () => void;
};

/**
 * What both windows have: the month, and the kind, which starts as what is proposed for that month, or else as what holds in
 * it. They work on the pay as it was when they opened, because the page behind them loads it again.
 */
function useDecision<Line extends { month: string; cover: Kind }, Kind extends string>(covers: Line[], open: OpenCover<Kind> | null, months: Option[], asked: string, kindIn: (line: Line, month: string) => Kind = (line) => line.cover) {
  const [first] = useState(() => [open?.month, asked, companyToday().slice(0, 7)].find((month) => months.some(({ value }) => value === month)) ?? months[0]?.value ?? '');
  const [month, setMonth] = useState(first);
  const [typed, setCover] = useState<Kind>();
  const [reason, setReason] = useState('');
  const asking = open?.month === month ? open : null;
  const held = heldIn(covers, month);
  const cover: Kind | '' = typed ?? (asking ? (asking.cover ?? '') : held ? kindIn(held, month) : '');
  return { month, setMonth, cover, setCover, reason, setReason, asking, held, wrong: { ...(!month && { month: 'Choose a month.' }), ...(!cover && { cover: 'Choose one of them.' }) } };
}
type Deciding = Pick<ReturnType<typeof useDecision>, 'month' | 'setMonth' | 'asking'>;

function MonthField({ deciding: { month, setMonth, asking }, months, error }: { deciding: Deciding; months: Option[]; error?: string }) {
  return (
    <>
      <SelectField label="From which month" placeholder="Choose a month" value={month} onChange={setMonth} options={months} error={error} />
      {month && month < companyToday().slice(0, 7) && <Note icon="info">What was paid for earlier months stays as it is.</Note>}
      {asking && <p className="hr-body">{asking.why}</p>}
    </>
  );
}

/** `needed`: when the server wants one. */
const ReasonField = ({ needed, value, onChange, error }: { needed: string; value: string; onChange: (value: string) => void; error?: string }) =>
  <TextArea label="Reason" helper={`${needed} Only the Owner and HR can read it.`} maxLength={500} value={value} onChange={onChange} error={error} />;

export function PfDialog({ employeeId, name, pay: openedWith, months, asked, onClose }: CoverDialogProps) {
  const form = useSetupForm(useSetPf(employeeId), onClose);
  const [{ version, pf }] = useState(openedWith);
  const deciding = useDecision<PfDecision, PfKind>(pf!.covers, pf!.open, months, asked);
  const { month, cover, setCover, reason, setReason, asking, held, wrong } = deciding;
  const [typedSides, setSides] = useState<string>();
  const sides = typedSides ?? (held ? `${held.employeeOn} ${held.employerOn}` : PF_SIDES[0].value);

  function submit() {
    const [employeeOn, employerOn] = (cover === 'OUT' ? PF_SIDES[0].value : sides).split(' ') as [PfBase, PfBase];
    return form.submit({ month, cover: cover as PfKind, employeeOn, employerOn, reason: reason.trim() || null, version }, { done: 'PF decided', fields: ['month', 'cover', ...(cover === 'OUT' ? [] : ['employeeOn', 'employerOn']), 'reason'], wrong });
  }
  const { fields } = form.problem;
  return (
    <SetupWindow title="PF" subtitle={name} form={form} onClose={onClose} onSubmit={() => void submit()}>
      <MonthField deciding={deciding} months={months} error={fields.month} />
      <ChoiceCards legend="In PF or not" quietLegend value={cover} onChange={setCover} choices={asking?.asksBefore ? PF_CHOICES_ASKING_BEFORE : PF_CHOICES} error={fields.cover} />
      {cover && cover !== 'OUT' && (
        <SelectField
          label="What PF is paid on"
          value={sides}
          onChange={setSides}
          options={PF_SIDES}
          helper={sides === PF_SIDES[0].value ? undefined : 'Both sides sign for this. Keep the letter under Documents.'}
          error={fields.employeeOn ?? fields.employerOn}
        />
      )}
      <Note icon="info">Another PF rate, pension on higher wages or an extra voluntary amount cannot be worked out here. Mark this person as not paid through payroll, and work the pay out by hand.</Note>
      <ReasonField needed="Needed for new full pay, and when you decide something else than what is proposed." value={reason} onChange={setReason} error={fields.reason} />
    </SetupWindow>
  );
}

export function EsiDialog({ employeeId, name, pay: openedWith, months, asked, onClose }: CoverDialogProps) {
  const form = useSetupForm(useSetEsi(employeeId), onClose);
  const [{ version, esi }] = useState(openedWith);
  const deciding = useDecision<EsiDecision, EsiKind>(esi!.covers, esi!.open, months, asked, esiKindIn);
  const { month, cover, setCover, reason, setReason, wrong } = deciding;
  const submit = () => form.submit({ month, cover: cover as EsiKind, reason: reason.trim() || null, version }, { done: 'ESI decided', fields: ['month', 'cover', 'reason'], wrong });
  const { fields } = form.problem;
  return (
    <SetupWindow title="ESI" subtitle={name} form={form} onClose={onClose} onSubmit={() => void submit()}>
      <MonthField deciding={deciding} months={months} error={fields.month} />
      <ChoiceCards legend="In ESI or not" quietLegend value={cover} onChange={setCover} choices={ESI_CHOICES} error={fields.cover} />
      <ReasonField needed="Needed when you decide something else than what is proposed." value={reason} onChange={setReason} error={fields.reason} />
    </SetupWindow>
  );
}
