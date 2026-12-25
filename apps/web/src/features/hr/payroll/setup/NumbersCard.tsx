import { useRef, useState } from 'react';
import { useSavePaySetup, type PaySetup, type ShopWithPlace } from '@/hooks/use-pay-setup';
import { formatDate } from '../../data/dates';
import { FIRST_EMPLOYEE_YEAR, unfinishedInputs, yearProblem } from '../../employees/typed-inputs';
import { Banner, Button, Card, CardTitle, DetailRow } from '../../ui/basics';
import { SelectField, TextField } from '../../ui/fields';
import { SetupWindow, useSetupForm } from './setup-window';

type Props = { setup: PaySetup; shops: ShopWithPlace[] };

function registrationText(isRegistered: boolean | null, since: string | null, code: string | null): string {
  if (isRegistered === null) return 'Nobody has said it yet';
  return isRegistered ? `Registered since ${formatDate(since!)}, code ${code}` : 'Not registered';
}

/** The registration for PF and ESI, and the shop for people without one. */
export function NumbersCard({ setup, shops, mayChange }: Props & { mayChange: boolean }) {
  const [isOpen, setIsOpen] = useState(false);
  const { pfRegistered, pfSince, pfCode, esiRegistered, esiSince, esiCode, defaultShopId, warnings } = setup;
  return (
    <Card>
      <CardTitle action={mayChange && <Button look="secondary" size="small" aria-label="Change PF, ESI and default shop" onClick={() => setIsOpen(true)}>Change</Button>}>PF, ESI and default shop</CardTitle>
      <dl className="border-t border-hr-pressed">
        <DetailRow label="PF">{registrationText(pfRegistered, pfSince, pfCode)}</DetailRow>
        <DetailRow label="ESI">{registrationText(esiRegistered, esiSince, esiCode)}</DetailRow>
        <DetailRow label="Default shop">{shops.find(({ id }) => id === defaultShopId)?.name ?? 'Not chosen yet'}</DetailRow>
      </dl>
      {warnings.length > 0 && <div className="flex flex-col gap-3 px-4 py-3">{warnings.map((warning) => <Banner key={warning} tone="warning" title={warning} />)}</div>}
      {isOpen && <NumbersDialog setup={setup} shops={shops} onClose={() => setIsOpen(false)} />}
    </Card>
  );
}

const YES_OR_NO = [{ value: 'yes', label: 'Yes' }, { value: 'no', label: 'No' }];
/** Empty: nobody has said it yet. */
type Registration = { registered: 'yes' | 'no' | ''; code: string; since: string };
const registrationOf = (isRegistered: boolean | null, code: string | null, since: string | null): Registration =>
  ({ registered: isRegistered === null ? '' : isRegistered ? 'yes' : 'no', code: code ?? '', since: since ?? '' });
/** What is sent. Without a registration there is no code and no day. */
function sentOf({ registered, code, since }: Registration) {
  const isRegistered = registered === 'yes';
  return { isRegistered: registered === '' ? null : isRegistered, code: isRegistered ? code.trim() : null, since: isRegistered ? since : null };
}

function NumbersDialog({ setup, shops, onClose }: Props & { onClose: () => void }) {
  const form = useSetupForm(useSavePaySetup(), onClose);
  const [version] = useState(setup.version);
  const [pf, setPf] = useState(() => registrationOf(setup.pfRegistered, setup.pfCode, setup.pfSince));
  const [esi, setEsi] = useState(() => registrationOf(setup.esiRegistered, setup.esiCode, setup.esiSince));
  const [offered] = useState(() => shops.filter(({ id, isActive }) => isActive || id === setup.defaultShopId));
  // A company with one shop has nothing to choose.
  const [shop, setShop] = useState(setup.defaultShopId ?? (offered.length === 1 ? offered[0].id : ''));
  const boxes = useRef<HTMLDivElement>(null);

  function submit() {
    const both = [['pf', pf], ['esi', esi]] as const;
    const shown = both.flatMap(([name, { registered }]) => [`${name}Registered`, ...(registered === 'yes' ? [`${name}Code`, `${name}Since`] : [])]);
    const wrong = Object.fromEntries(both.filter(([, { registered }]) => registered === 'yes').flatMap(([name, { code, since }]) => {
      const dayProblem = since ? yearProblem(since, FIRST_EMPLOYEE_YEAR) : 'Choose the day.';
      return [...(code.trim() ? [] : [[`${name}Code`, 'Enter the code.']]), ...(dayProblem ? [[`${name}Since`, dayProblem]] : [])];
    }));
    const [sentPf, sentEsi] = [sentOf(pf), sentOf(esi)];
    return form.submit({
      defaultShopId: shop || null,
      pfRegistered: sentPf.isRegistered, pfCode: sentPf.code, pfSince: sentPf.since,
      esiRegistered: sentEsi.isRegistered, esiCode: sentEsi.code, esiSince: sentEsi.since,
      version,
    }, { done: 'Pay setup saved', fields: ['defaultShopId', ...shown], wrong: { ...wrong, ...unfinishedInputs(boxes.current) } });
  }
  const { fields } = form.problem;
  return (
    <SetupWindow title="PF, ESI and default shop" form={form} onClose={onClose} onSubmit={() => void submit()}>
      <div ref={boxes} className="flex flex-col gap-4">
        <RegistrationFields what="PF" name="pf" value={pf} onChange={setPf} errors={fields} />
        <RegistrationFields what="ESI" name="esi" value={esi} onChange={setEsi} errors={fields} />
      </div>
      <SelectField label="Default shop" helper="People without a shop count for this one." placeholder="Choose a shop" value={shop} onChange={setShop} options={offered.map(({ id, name }) => ({ value: id, label: name }))} error={fields.defaultShopId} />
    </SetupWindow>
  );
}

function RegistrationFields({ what, name, value, onChange, errors }: { what: string; name: string; value: Registration; onChange: (value: Registration) => void; errors: Record<string, string> }) {
  const { registered, code, since } = value;
  return (
    <>
      <SelectField label={`Registered for ${what}`} placeholder="Choose yes or no" value={registered} onChange={(next) => onChange({ ...value, registered: next as Registration['registered'] })} options={YES_OR_NO} error={errors[`${name}Registered`]} />
      {registered === 'yes' && (
        <>
          <TextField label={`${what} code`} autoComplete="off" maxLength={30} value={code} onChange={(next) => onChange({ ...value, code: next })} error={errors[`${name}Code`]} />
          <TextField label={`Registered for ${what} since`} name={`${name}Since`} type="date" value={since} onChange={(next) => onChange({ ...value, since: next })} error={errors[`${name}Since`]} />
        </>
      )}
    </>
  );
}
