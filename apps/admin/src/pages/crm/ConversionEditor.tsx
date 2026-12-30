import { Select } from '@/components/ui/Select';
import type { CrmConversion } from '@/lib/crm-setup-api';
import { Row, Rows, Switch, type EditorProps } from './parts';

const STEPS: { key: 'keepSalesPerson' | 'askGstin' | 'startQuotation'; label: string; note?: string }[] = [
  { key: 'keepSalesPerson', label: 'Keep the salesperson', note: "The lead's owner becomes the customer's sales person" },
  { key: 'askGstin', label: 'Ask for GSTIN when a company is given' },
  { key: 'startQuotation', label: 'Start a quotation at once' },
];

export function ConversionEditor({ setup, customerGroups, change }: EditorProps) {
  const { conversion } = setup;
  const set = (patch: Partial<CrmConversion>) => change('conversion', { ...conversion, ...patch });
  const group = conversion.customerGroupId;
  return (
    <>
      <Rows>
        <Row title="Look for the same customer first" note="By phone, email and GSTIN. Always on, so no customer exists twice">
          <Switch on locked label="Look for the same customer first" />
        </Row>
        {STEPS.map((step) => (
          <Row key={step.key} title={step.label} note={step.note}>
            <Switch on={conversion[step.key]} label={step.label} onChange={(on) => set({ [step.key]: on })} />
          </Row>
        ))}
      </Rows>
      {(customerGroups.length > 0 || group) && (
        <label className="mt-3 block text-sm font-medium text-slate-900">
          Put new customers in the group
          <Select value={group ?? ''} onChange={(event) => set({ customerGroupId: event.target.value || null })} className="mt-1 block w-full sm:w-72">
            <option value="">No group</option>
            {group && !customerGroups.some((one) => one.id === group) && <option value={group}>A group that can no longer be used</option>}
            {customerGroups.map((one) => (
              <option key={one.id} value={one.id}>
                {one.name}
              </option>
            ))}
          </Select>
        </label>
      )}
    </>
  );
}
