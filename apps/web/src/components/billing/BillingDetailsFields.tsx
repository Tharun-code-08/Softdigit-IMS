import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { BILLING_STATES, cleanGstin, type BillingDetailsErrors, type BillingDetailsForm } from '@/lib/billing-details';

const selectClass = 'h-10 w-full rounded-md border border-input bg-background px-3 text-sm';

/**
 * The details the GST invoice of a subscription is made out to. All optional; a buyer without a GSTIN leaves it empty and
 * still gets an invoice. `idPrefix` keeps the ids apart when two forms are on one page.
 */
export function BillingDetailsFields({
  value,
  onChange,
  errors,
  disabled,
  idPrefix = 'billing',
  showEmail = true,
}: {
  value: BillingDetailsForm;
  onChange: (next: BillingDetailsForm, changed: keyof BillingDetailsForm) => void;
  errors: BillingDetailsErrors;
  disabled?: boolean;
  idPrefix?: string;
  /** The billing contact is only asked on the signed-in page, where it can be saved. */
  showEmail?: boolean;
}) {
  const set = (key: keyof BillingDetailsForm, next: string) => onChange({ ...value, [key]: next }, key);
  const error = (key: keyof BillingDetailsForm) => errors[key] ? <p role="alert" className="mt-1 text-xs text-destructive">{errors[key]}</p> : null;
  return (
    <div className="grid gap-3 sm:grid-cols-2">
      <div className="sm:col-span-2">
        <Label htmlFor={`${idPrefix}-legal-name`}>Legal name</Label>
        <Input id={`${idPrefix}-legal-name`} autoComplete="organization" maxLength={150} disabled={disabled} value={value.legalName} onChange={(event) => set('legalName', event.target.value)} />
      </div>
      <div>
        <Label htmlFor={`${idPrefix}-gstin`}>GSTIN (optional)</Label>
        <Input
          id={`${idPrefix}-gstin`}
          className="uppercase"
          maxLength={15}
          disabled={disabled}
          aria-invalid={Boolean(errors.gstin)}
          value={value.gstin}
          onChange={(event) => set('gstin', cleanGstin(event.target.value))}
        />
        {error('gstin')}
      </div>
      <div>
        <Label htmlFor={`${idPrefix}-state`}>State</Label>
        <select id={`${idPrefix}-state`} className={selectClass} disabled={disabled} aria-invalid={Boolean(errors.stateCode)} value={value.stateCode} onChange={(event) => set('stateCode', event.target.value)}>
          <option value="">Choose a state</option>
          {BILLING_STATES.map((state) => <option key={state.code} value={state.code}>{state.name} ({state.code})</option>)}
        </select>
        {error('stateCode')}
      </div>
      <div className="sm:col-span-2">
        <Label htmlFor={`${idPrefix}-address`}>Address</Label>
        <Textarea id={`${idPrefix}-address`} autoComplete="street-address" rows={2} maxLength={300} disabled={disabled} value={value.address} onChange={(event) => set('address', event.target.value)} />
      </div>
      {showEmail ? (
        <div className="sm:col-span-2">
          <Label htmlFor={`${idPrefix}-email`}>Billing email (optional)</Label>
          <Input id={`${idPrefix}-email`} type="email" autoComplete="email" maxLength={254} disabled={disabled} aria-invalid={Boolean(errors.email)} value={value.email} onChange={(event) => set('email', event.target.value)} />
          <p className="mt-1 text-xs text-muted-foreground">Invoices and billing notices are copied here as well as to the owner.</p>
          {error('email')}
        </div>
      ) : null}
    </div>
  );
}
