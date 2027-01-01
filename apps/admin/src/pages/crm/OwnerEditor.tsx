import { OWNER_PARTS } from '@/lib/crm-setup-editing';
import { Row, Rows, Switch, type EditorProps } from './parts';

export function OwnerEditor({ setup, change }: EditorProps) {
  const { ownerMay, shopSeesAll, customerMoney } = setup;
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
      </Rows>
    </>
  );
}
