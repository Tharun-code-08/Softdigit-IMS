import type { CrmAi, AiSignal } from '@/lib/crm-setup-api';
import { AI_SIGNALS } from '@/lib/crm-setup-editing';
import { inputClass, InWords, Row, Rows, Switch, type EditorProps } from './parts';

const MARKS: { key: keyof CrmAi['marks']; label: string; note: string }[] = [
  { key: 'company', label: 'Company details do not fit', note: 'What they say about their company cannot be true, or the GSTIN is wrong' },
  { key: 'mistake', label: 'Looks like a mistake', note: 'They wrote or tapped by mistake' },
  { key: 'junk', label: 'Looks like junk', note: 'Spam, abuse, or nothing to do with the shop' },
];
/** An emptied box is not a zero: it stays empty, and the save says so. */
const read = (text: string) => (text.trim() === '' ? Number.NaN : Number(text));
const show = (value: number) => (Number.isNaN(value) ? '' : value);

export function AiEditor({ setup, change }: EditorProps) {
  const { ai, scoring, features } = setup;
  const set = (patch: Partial<CrmAi>) => change('ai', { ...ai, ...patch });
  const number = (label: string, value: number, onChange: (to: number) => void, note?: string) => (
    <Row key={label} title={label} note={note}>
      <input type="number" inputMode="numeric" aria-label={label} className={`${inputClass} !w-28`} value={show(value)} onChange={(event) => onChange(read(event.target.value))} />
    </Row>
  );
  return (
    <>
      {!features.aiScore && <InWords>AI scoring is off for this company. Switch it on under Which features are on.</InWords>}
      <label className="mt-3 block text-sm font-medium text-slate-900">
        What the shop sells
        <textarea className={`${inputClass} mt-1 block`} rows={3} maxLength={1000} value={ai.about} onChange={(event) => set({ about: event.target.value })} />
      </label>
      <p className="mt-1 text-xs text-slate-500">Told to the AI, so that it can tell junk from an enquiry. No prices and no stock.</p>

      <h3 className="mt-5 text-sm font-semibold text-slate-900">Which leads go to Verify by call?</h3>
      <Rows>
        {MARKS.map(({ key, label, note }) => (
          <Row key={key} title={label} note={note}>
            <Switch on={ai.marks[key]} label={label} onChange={(on) => set({ marks: { ...ai.marks, [key]: on } })} />
          </Row>
        ))}
      </Rows>

      <h3 className="mt-5 text-sm font-semibold text-slate-900">What is each sign worth?</h3>
      <Rows>
        {(Object.keys(AI_SIGNALS) as AiSignal[]).map((signal) => number(AI_SIGNALS[signal], scoring.points[signal], (to) => change('scoring', { ...scoring, points: { ...scoring.points, [signal]: to } })))}
        {number('Hot from', scoring.hotFrom, (hotFrom) => change('scoring', { ...scoring, hotFrom }), 'Points')}
        {number('Warm from', scoring.warmFrom, (warmFrom) => change('scoring', { ...scoring, warmFrom }), 'Below this a lead is Cold')}
      </Rows>

      <h3 className="mt-5 text-sm font-semibold text-slate-900">How much may it do?</h3>
      <Rows>{number('AI checks in a month, at most', ai.monthlyRuns, (monthlyRuns) => set({ monthlyRuns }), 'A lead checked again after a new message counts again. Over this, a new lead shows as not judged')}</Rows>
      <InWords>The AI reads the enquiry and says what it sees. The points decide Hot, Warm or Cold. It changes no status and sends nothing.</InWords>
    </>
  );
}
