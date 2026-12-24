import { useRef, useState } from 'react';
import { useSetCheckInRule, type CheckInWay, type PersonCheckInRules } from '@/hooks/use-check-in-rules';
import { useHrShops } from '@/hooks/use-hr-setup';
import { showActionSuccess } from '@/lib/action-feedback';
import { formatDate } from '../data/dates';
import { companyToday } from '../payroll/payroll-format';
import { otherLinesText } from '../roster/roster-text';
import { NO_PROBLEM, saveProblem } from '../roster/save-problem';
import { Banner, Button, LoadProblem, Note } from '../ui/basics';
import { CancelButton, Modal } from '../ui/dialogs';
import { Checkbox, ChoiceCards, TextArea, TextField } from '../ui/fields';
import { NO_HOME_SHOP, otherShops, ruleText, WAYS } from './check-in-text';
import { FIRST_PAYROLL_YEAR, unfinishedInputs, yearProblem } from './typed-inputs';

const CHOICES = (['PHONE', 'HR_MARKS', 'NOT_NEEDED'] as const).map((value) => ({ value, ...WAYS[value] }));

type Form = { way: CheckInWay; shopIds: string[]; outside: boolean; from: string; reason: string };

/** Which days are too old or too far ahead is left to the server. */
function problemsOf({ from, reason }: Form): Record<string, string> {
  const day = from ? yearProblem(from, FIRST_PAYROLL_YEAR) : 'Choose the first day.';
  return { ...(day && { from: day }), ...(!reason.trim() && { reason: 'Write why.' }) };
}

export function CheckInRuleDialog({ employeeId, name, rules, onClose }: { employeeId: string; name: string; rules: PersonCheckInRules; onClose: () => void }) {
  const { now, coming, earlier, homeShop } = rules;
  const save = useSetCheckInRule(employeeId);
  const chosenBefore = otherShops(now, homeShop);
  const [form, setForm] = useState<Form>(() => ({ way: now?.way ?? 'PHONE', shopIds: chosenBefore.map((shop) => shop.id), outside: now?.outside ?? false, from: companyToday(), reason: '' }));
  const [problem, setProblem] = useState(NO_PROBLEM);
  const dateBox = useRef<HTMLDivElement>(null);
  const set = (patch: Partial<Form>) => setForm((before) => ({ ...before, ...patch }));
  const byPhone = form.way === 'PHONE';
  // While a year is typed the browser already gives dates, such as in the year 2.
  const day = yearProblem(form.from, FIRST_PAYROLL_YEAR) ? '' : form.from;
  const others = otherLinesText(now, coming, day, (rule) => `“${ruleText(rule, homeShop)}”`, earlier);

  async function submit() {
    const fields = { ...problemsOf(form), ...unfinishedInputs(dateBox.current) };
    setProblem({ fields, window: '' });
    if (Object.keys(fields).length > 0) return;
    try {
      const { way, shopIds, outside, from, reason } = form;
      await save.mutateAsync({ way, shopIds: byPhone ? shopIds : [], outside: byPhone && outside, from, reason: reason.trim() });
      showActionSuccess({ message: `From ${formatDate(from)}: ${WAYS[way].title}` });
      onClose();
    } catch (err: unknown) {
      setProblem(saveProblem(err, ['way', 'from', 'reason', ...(byPhone ? ['shopIds', 'outside'] : [])]));
    }
  }

  const errors = problem.fields;
  return (
    <Modal
      title="How this person checks in"
      subtitle={`${name}. Now “${now ? ruleText(now, homeShop) : WAYS.PHONE.title}”`}
      busy={save.isPending}
      onClose={onClose}
      onSubmit={() => void submit()}
      footer={<><CancelButton busy={save.isPending} onClick={onClose} /><Button type="submit" busy={save.isPending && 'Saving'}>Save</Button></>}
    >
      <ChoiceCards legend="Way of checking in" hideLegend value={form.way} onChange={(way) => { set({ way }); setProblem(NO_PROBLEM); }} choices={CHOICES} />
      <Problem text={errors.way} />
      {byPhone && (
        <>
          <Note icon="info">{homeShop ? `${homeShop.name} is the home shop. They can always check in there.` : `${NO_HOME_SHOP}.`}</Note>
          <OtherShopsField homeShopId={homeShop?.id} chosenBefore={chosenBefore} chosen={form.shopIds} onChange={(shopIds) => set({ shopIds })} error={errors.shopIds} />
          <Checkbox showLabel label={homeShop ? 'Also outside the shop. Without this, the rule of the home shop decides.' : 'Also outside the shop'} checked={form.outside} onChange={(outside) => set({ outside })} />
          <Problem text={errors.outside} />
        </>
      )}
      <div ref={dateBox}>
        <TextField label="From which day" name="from" type="date" value={form.from} onChange={(from) => set({ from })} helper="Today or later, or back to the first day of last month." error={errors.from} />
      </div>
      {others && <Note icon="info">{others}</Note>}
      <TextArea label="Reason" helper="It stands in the change history." value={form.reason} onChange={(reason) => set({ reason })} error={errors.reason} />
      {problem.window && <Banner tone="danger" title={problem.window} />}
    </Modal>
  );
}

const Problem = ({ text }: { text?: string }) => (text ? <p role="alert" className="hr-foot text-hr-danger">{text}</p> : null);

type OtherShopsProps = { homeShopId?: string; chosenBefore: { id: string; name: string }[]; chosen: string[]; onChange: (ids: string[]) => void; error?: string };

function OtherShopsField({ homeShopId, chosenBefore, chosen, onChange, error }: OtherShopsProps) {
  const shops = useHrShops();
  const open = (shops.data ?? []).filter((shop) => shop.id !== homeShopId);
  // A shop that is closed by now is not in the list any more, but the rule may still name it.
  const choices = [...open, ...chosenBefore.filter((shop) => !open.some((one) => one.id === shop.id))];
  return (
    <>
      {shops.isLoadingError && <LoadProblem what="list of shops" error={shops.error} onRetry={() => void shops.refetch()} />}
      {choices.length > 0 && (
        <div role="group" aria-label="Other allowed shops" className="flex shrink-0 flex-col gap-3">
          <span className="hr-foot-strong">Other allowed shops</span>
          <div className="flex max-h-60 shrink-0 flex-col gap-3 overflow-y-auto p-1">
            {choices.map((shop) => (
              <Checkbox key={shop.id} showLabel label={shop.name} checked={chosen.includes(shop.id)} onChange={(on) => onChange(on ? [...chosen, shop.id] : chosen.filter((id) => id !== shop.id))} />
            ))}
          </div>
        </div>
      )}
      <Problem text={error} />
    </>
  );
}
