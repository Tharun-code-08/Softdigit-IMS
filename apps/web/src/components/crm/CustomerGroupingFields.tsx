import { Label } from '@/components/ui/label';
import { useCrmNodes } from '@/hooks/use-crm';
import { useModuleUsable } from '@/hooks/use-module-config';
import { assignableOptions } from '@/lib/crm-tree';

const selectClass = 'h-9 w-full rounded-md border border-input bg-background px-2 text-sm';

export type CustomerGrouping = { customerGroupId: string; territoryId: string; salesPersonId: string };

/**
 * B2.2b: a customer's group, territory and sales person (module crm-groups). On a new customer a
 * blank group or territory takes the company's default; on an edit, blank clears it.
 */
export function CustomerGroupingFields({ value, onChange, creating, rows = false }: {
  value: CustomerGrouping; onChange: (patch: Partial<CustomerGrouping>) => void; creating: boolean;
  /** Inside a Zoho-style form-rows form: the three choices share one line, label beside each. */
  rows?: boolean;
}) {
  const usable = useModuleUsable()('crm-groups');
  const groups = useCrmNodes('customer-groups');
  const territories = useCrmNodes('territories');
  const people = useCrmNodes('sales-persons');
  if (!usable) return null;
  const defaultName = (nodes: { name: string; isDefault?: boolean; isActive: boolean; isGroup: boolean }[] | undefined) => nodes?.find((n) => n.isDefault && n.isActive && !n.isGroup)?.name;
  const blank = (nodes: { name: string; isDefault?: boolean; isActive: boolean; isGroup: boolean }[] | undefined) =>
    creating && defaultName(nodes) ? `Company default (${defaultName(nodes)})` : 'None';
  const fields: { key: keyof CustomerGrouping; label: string; id: string; nodes: typeof groups.data; blankLabel: string }[] = [
    { key: 'customerGroupId', label: 'Customer group', id: 'customer-group', nodes: groups.data, blankLabel: blank(groups.data) },
    { key: 'territoryId', label: 'Territory', id: 'customer-territory', nodes: territories.data, blankLabel: blank(territories.data) },
    { key: 'salesPersonId', label: 'Sales person', id: 'customer-sales-person', nodes: people.data, blankLabel: 'None' },
  ];
  return (
    <div className={rows ? 'fr-pair' : 'grid gap-4 sm:grid-cols-3'} data-testid="customer-grouping">
      {fields.map((f) => (
        <div key={f.key} className={rows ? 'fr-sm' : 'space-y-2'}>
          <Label htmlFor={f.id}>{f.label}</Label>
          <select id={f.id} className={selectClass} value={value[f.key]} onChange={(e) => onChange({ [f.key]: e.target.value })}>
            <option value="">{f.blankLabel}</option>
            {assignableOptions(f.nodes ?? []).map((o) => (
              <option key={o.id} value={o.id}>
                {o.label}
              </option>
            ))}
          </select>
        </div>
      ))}
    </div>
  );
}
