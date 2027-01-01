import { OWNER_PARTS } from '@/lib/crm-setup-editing';
import { inputClass, Row, Rows, Switch, type EditorProps } from './parts';

const PRIORITIES = [{ key: 'URGENT', name: 'Urgent' }, { key: 'HIGH', name: 'High' }, { key: 'NORMAL', name: 'Normal' }, { key: 'LOW', name: 'Low' }] as const;

export function OwnerEditor({ setup, change }: EditorProps) {
  const { ownerMay, shopSeesAll, customerMoney, cleanup, service } = setup;
  return (
    <>
      <Rows>
        {OWNER_PARTS.map(({ part, label }) => (
          <Row key={part} title={label}>
            <Switch on={ownerMay.includes(part)} label={label} onChange={(on) => change('ownerMay', on ? [...ownerMay, part] : ownerMay.filter((one) => one !== part))} />
          </Row>
        ))}
      </Rows>
      <h3 className="mt-5 text-sm font-semibold text-slate-900">Who sees the leads?</h3>
      <Rows>
        <Row title="Everybody in a shop sees all its leads" note="Off: staff see their own leads and the ones nobody has yet, managers see all. Only your team changes this">
          <Switch on={shopSeesAll} label="Everybody in a shop sees all its leads" onChange={(on) => change('shopSeesAll', on)} />
        </Row>
        <Row title="Customer pages show money from Accounting" note="Invoices, payments and the balance, only to people who may read Accounting">
          <Switch on={customerMoney} label="Customer pages show money from Accounting" onChange={(on) => change('customerMoney', on)} />
        </Row>
        <Row title="Old closed leads go to the Bin" note="After this many months, 6 to 60. Empty: they stay">
          <input type="number" min={6} max={60} aria-label="Months until a closed lead goes" value={cleanup.closedLeadMonths ?? ''} onChange={(event) => change('cleanup', { closedLeadMonths: event.target.value === '' ? null : Number(event.target.value) })} className={`${inputClass} !w-20`} />
        </Row>
        {PRIORITIES.map(({ key, name }) => (
          <Row key={key} title={`${name} tickets are solved within`} note={key === 'URGENT' ? 'Hours the company is at work. A late ticket is told to the manager' : undefined}>
            <input type="number" min={1} max={720} aria-label={`Working hours for ${name.toLowerCase()} tickets`} value={service.hours[key] || ''} onChange={(event) => change('service', { hours: { ...service.hours, [key]: Number(event.target.value) } })} className={`${inputClass} !w-20`} />
          </Row>
        ))}
      </Rows>
    </>
  );
}
