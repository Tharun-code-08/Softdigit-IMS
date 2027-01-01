import { OWNER_PARTS } from '@/lib/crm-setup-editing';
import { inputClass, Row, Rows, Switch, type EditorProps } from './parts';

const PRIORITIES = [{ key: 'URGENT', name: 'Urgent' }, { key: 'HIGH', name: 'High' }, { key: 'NORMAL', name: 'Normal' }, { key: 'LOW', name: 'Low' }] as const;

export function OwnerEditor({ setup, change }: EditorProps) {
  const { ownerMay, shopSeesAll, customerMoney, cleanup, loyalty, visits, service } = setup;
  const points = (more: Partial<typeof loyalty>) => change('loyalty', { ...loyalty, ...more });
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
        <Row title="Points for each 100 of a sale" note="Of an invoice without tax. 0: no points for sales">
          <input type="number" min={0} max={1000} aria-label="Points for each 100 of a sale" value={loyalty.pointsPer100} onChange={(event) => points({ pointsPer100: Number(event.target.value) })} className={`${inputClass} !w-20`} />
        </Row>
        <Row title="Points for sending somebody" note="Once that person has bought for the first time. 0: none">
          <input type="number" min={0} max={100000} aria-label="Points for sending somebody" value={loyalty.referralPoints} onChange={(event) => points({ referralPoints: Number(event.target.value) })} className={`${inputClass} !w-20`} />
        </Row>
        <Row title="Points end after so many months" note="1 to 120. Empty: they do not end">
          <input type="number" min={1} max={120} aria-label="Months until points end" value={loyalty.expiryMonths ?? ''} onChange={(event) => points({ expiryMonths: event.target.value === '' ? null : Number(event.target.value) })} className={`${inputClass} !w-20`} />
        </Row>
        <Row title="Sales count for points from" note="Needed as soon as there are points. Older sales give none">
          <input type="date" aria-label="Sales count for points from" value={loyalty.startsOn ?? ''} onChange={(event) => points({ startsOn: event.target.value || null })} className={`${inputClass} !w-40`} />
        </Row>
        <Row title="The place of a visit is kept" note="Days, 1 to 365. Then only the time of the visit stays">
          <input type="number" min={1} max={365} aria-label="Days the place of a visit is kept" value={visits.keepPlaceDays} onChange={(event) => change('visits', { keepPlaceDays: Number(event.target.value) })} className={`${inputClass} !w-20`} />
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
