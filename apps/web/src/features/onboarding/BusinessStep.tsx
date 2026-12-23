import { useEffect, useMemo, useState, type FormEvent } from 'react';
import { toast } from 'sonner';
import { apiError, useSaveProfile, type BusinessProfile, type OnboardingState } from '@/api/onboarding';
import { FormErrorBanner } from '@/components/shared';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { getApiErrorMessage } from '@/lib/api-error';

const INDUSTRIES = ['Retail', 'Supermarket', 'Grocery', 'Electronics', 'Fashion and apparel', 'Pharmacy', 'Wholesale', 'Restaurant and food service', 'Manufacturing', 'Other'];
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

function timeZones(): string[] {
  const intl = Intl as unknown as { supportedValuesOf?: (key: string) => string[] };
  return intl.supportedValuesOf?.('timeZone') ?? ['Asia/Kolkata', 'Asia/Dubai', 'Asia/Singapore', 'Europe/London', 'America/New_York', 'UTC'];
}

const EMPTY: BusinessProfile = {
  businessName: '',
  industry: '',
  businessType: '',
  country: 'India',
  state: '',
  currency: 'INR',
  timeZone: 'Asia/Kolkata',
  locale: 'en-IN',
  address: { line1: '', line2: '', city: '', postalCode: '' },
  contact: { name: '', email: '', phone: '' },
  financialYearStartMonth: 4,
  tax: { regime: 'GST', registrationNumber: '', pan: '', legalName: '', pricesIncludeTax: false, defaultRate: 18 },
  operations: { costingMethod: 'AVERAGE', units: [], paymentMethods: [] },
};

function merge(saved: Partial<BusinessProfile> | null): BusinessProfile {
  if (!saved) return EMPTY;
  return {
    ...EMPTY,
    ...saved,
    address: { ...EMPTY.address, ...saved.address },
    contact: { ...EMPTY.contact, ...saved.contact },
    tax: { ...EMPTY.tax, ...saved.tax },
    operations: { ...EMPTY.operations, ...saved.operations },
  } as BusinessProfile;
}

type FieldErrors = Record<string, string>;

/** Required fields checked before sending; the server validates everything again. */
function localErrors(p: BusinessProfile): FieldErrors {
  const e: FieldErrors = {};
  const need = (path: string, value: string) => {
    if (!value.trim()) e[path] = 'Required';
  };
  need('businessName', p.businessName);
  need('industry', p.industry);
  need('businessType', p.businessType);
  need('country', p.country);
  need('state', p.state);
  need('address.line1', p.address.line1);
  need('address.city', p.address.city);
  need('address.postalCode', p.address.postalCode);
  need('contact.name', p.contact.name);
  need('contact.email', p.contact.email);
  need('contact.phone', p.contact.phone);
  if (!/^[A-Z]{3}$/.test(p.currency)) e.currency = 'Use a three-letter code such as INR';
  if (p.contact.email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(p.contact.email)) e['contact.email'] = 'Enter a valid email address';
  return e;
}

function Field({ id, label, error, children, hint }: { id: string; label: string; error?: string; hint?: string; children: React.ReactNode }) {
  return (
    <div className="space-y-1.5">
      <Label htmlFor={id}>{label}</Label>
      {children}
      {hint && !error && <p className="text-xs text-muted-foreground">{hint}</p>}
      {error && (
        <p id={`${id}-error`} className="text-xs text-destructive" role="alert">
          {error}
        </p>
      )}
    </div>
  );
}

const selectClass = 'h-10 w-full rounded-md border border-input bg-background px-3 text-sm';

/** Step 1: business information, saved with the revision it was read at. */
export function BusinessStep({ state, onSaved }: { state: OnboardingState; onSaved: () => void }) {
  const [profile, setProfile] = useState<BusinessProfile>(() => merge(state.businessProfile));
  const [errors, setErrors] = useState<FieldErrors>({});
  const [banner, setBanner] = useState<string | null>(null);
  const save = useSaveProfile();
  const zones = useMemo(timeZones, []);
  const readOnly = !state.canManage;

  useEffect(() => setProfile(merge(state.businessProfile)), [state.businessProfile]);

  const set = <K extends keyof BusinessProfile>(key: K, value: BusinessProfile[K]) => setProfile((p) => ({ ...p, [key]: value }));
  const setIn = <K extends 'address' | 'contact' | 'tax' | 'operations'>(group: K, key: keyof BusinessProfile[K], value: unknown) =>
    setProfile((p) => ({ ...p, [group]: { ...p[group], [key]: value } }));
  const err = (path: string) => errors[path];
  const aria = (path: string) => (errors[path] ? { 'aria-invalid': true, 'aria-describedby': `${path.replace('.', '-')}-error` } : {});

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    setBanner(null);
    const local = localErrors(profile);
    setErrors(local);
    if (Object.keys(local).length) {
      setBanner('Fill in the highlighted fields.');
      return;
    }
    try {
      await save.mutateAsync({ profile, revision: state.revision });
      toast.success('Business profile saved');
      onSaved();
    } catch (error) {
      const api = apiError(error);
      if (api.code === 'INVALID_BUSINESS_PROFILE') {
        const issues = (api.details?.issues ?? []) as { path: string; message: string }[];
        setErrors(Object.fromEntries(issues.map((i) => [i.path, i.message])));
        setBanner('Some values were not accepted. Check the highlighted fields.');
      } else if (api.code === 'ONBOARDING_REVISION_CONFLICT') {
        setBanner('Someone else saved the profile while you were editing. Reload the page to see their changes before saving again.');
      } else {
        setBanner(getApiErrorMessage(error, 'Could not save the profile'));
      }
    }
  };

  const id = (path: string) => path.replace('.', '-');

  return (
    <form onSubmit={submit} className="space-y-6" noValidate>
      {banner && <FormErrorBanner message={banner} />}
      <fieldset disabled={readOnly || save.isPending} className="grid gap-4 sm:grid-cols-2">
        <legend className="mb-2 text-sm font-semibold">Business</legend>
        <Field id="businessName" label="Business name" error={err('businessName')}>
          <Input id="businessName" value={profile.businessName} onChange={(e) => set('businessName', e.target.value)} {...aria('businessName')} />
        </Field>
        <Field id="industry" label="Industry" error={err('industry')}>
          <select id="industry" className={selectClass} value={profile.industry} onChange={(e) => set('industry', e.target.value)} {...aria('industry')}>
            <option value="">Choose…</option>
            {INDUSTRIES.map((i) => (
              <option key={i}>{i}</option>
            ))}
          </select>
        </Field>
        <Field id="businessType" label="Business type" error={err('businessType')} hint="For example: single store, chain, distributor">
          <Input id="businessType" value={profile.businessType} onChange={(e) => set('businessType', e.target.value)} {...aria('businessType')} />
        </Field>
        <Field id="financialYear" label="Financial year starts in" error={err('financialYearStartMonth')}>
          <select id="financialYear" className={selectClass} value={profile.financialYearStartMonth} onChange={(e) => set('financialYearStartMonth', Number(e.target.value))}>
            {MONTHS.map((m, i) => (
              <option key={m} value={i + 1}>
                {m}
              </option>
            ))}
          </select>
        </Field>
      </fieldset>

      <fieldset disabled={readOnly || save.isPending} className="grid gap-4 max-md:grid-cols-2 max-md:*:col-span-2 max-md:[&>:nth-child(n+4):nth-child(-n+7)]:col-span-1 sm:grid-cols-2">
        <legend className="mb-2 text-sm font-semibold">Address and region</legend>
        <Field id={id('address.line1')} label="Address" error={err('address.line1')}>
          <Input id={id('address.line1')} value={profile.address.line1} onChange={(e) => setIn('address', 'line1', e.target.value)} {...aria('address.line1')} />
        </Field>
        <Field id={id('address.line2')} label="Address line 2 (optional)">
          <Input id={id('address.line2')} value={profile.address.line2 ?? ''} onChange={(e) => setIn('address', 'line2', e.target.value)} />
        </Field>
        <Field id={id('address.city')} label="City" error={err('address.city')}>
          <Input id={id('address.city')} value={profile.address.city} onChange={(e) => setIn('address', 'city', e.target.value)} {...aria('address.city')} />
        </Field>
        <Field id={id('address.postalCode')} label="Postal code" error={err('address.postalCode')}>
          <Input id={id('address.postalCode')} inputMode="numeric" autoComplete="postal-code" value={profile.address.postalCode} onChange={(e) => setIn('address', 'postalCode', e.target.value)} {...aria('address.postalCode')} />
        </Field>
        <Field id="state" label="State" error={err('state')}>
          <Input id="state" value={profile.state} onChange={(e) => set('state', e.target.value)} {...aria('state')} />
        </Field>
        <Field id="country" label="Country" error={err('country')}>
          <Input id="country" value={profile.country} onChange={(e) => set('country', e.target.value)} {...aria('country')} />
        </Field>
        <Field id="currency" label="Accounting currency" error={err('currency')} hint="Three-letter code. Opening balances must be in this currency.">
          <Input id="currency" maxLength={3} value={profile.currency} onChange={(e) => set('currency', e.target.value.toUpperCase())} {...aria('currency')} />
        </Field>
        <Field id="timeZone" label="Time zone" error={err('timeZone')}>
          <select id="timeZone" className={selectClass} value={profile.timeZone} onChange={(e) => set('timeZone', e.target.value)}>
            {/* The browser may list a zone under another name (Asia/Calcutta for Asia/Kolkata): always show the saved one. */}
            {(zones.includes(profile.timeZone) ? zones : [profile.timeZone, ...zones]).map((z) => (
              <option key={z}>{z}</option>
            ))}
          </select>
        </Field>
      </fieldset>

      <fieldset disabled={readOnly || save.isPending} className="grid gap-4 sm:grid-cols-3">
        <legend className="mb-2 text-sm font-semibold">Contact</legend>
        <Field id={id('contact.name')} label="Contact name" error={err('contact.name')}>
          <Input id={id('contact.name')} value={profile.contact.name} onChange={(e) => setIn('contact', 'name', e.target.value)} {...aria('contact.name')} />
        </Field>
        <Field id={id('contact.email')} label="Email" error={err('contact.email')}>
          <Input id={id('contact.email')} type="email" value={profile.contact.email} onChange={(e) => setIn('contact', 'email', e.target.value)} {...aria('contact.email')} />
        </Field>
        <Field id={id('contact.phone')} label="Phone" error={err('contact.phone')}>
          <Input id={id('contact.phone')} type="tel" value={profile.contact.phone} onChange={(e) => setIn('contact', 'phone', e.target.value)} {...aria('contact.phone')} />
        </Field>
      </fieldset>

      <fieldset disabled={readOnly || save.isPending} className="grid gap-4 sm:grid-cols-2">
        <legend className="mb-2 text-sm font-semibold">Tax and inventory</legend>
        <Field id="taxRegime" label="Tax regime" error={err('tax.regime')}>
          <select id="taxRegime" className={selectClass} value={profile.tax.regime} onChange={(e) => setIn('tax', 'regime', e.target.value)}>
            <option value="GST">GST (India)</option>
            <option value="VAT">VAT</option>
            <option value="NONE">No tax</option>
          </select>
        </Field>
        <Field id="taxRegistration" label="Tax registration number (optional)" error={err('tax.registrationNumber')} hint={profile.tax.regime === 'GST' ? '15-character GSTIN' : undefined}>
          <Input id="taxRegistration" value={profile.tax.registrationNumber ?? ''} onChange={(e) => setIn('tax', 'registrationNumber', e.target.value.toUpperCase())} {...aria('tax.registrationNumber')} />
        </Field>
        {profile.tax.regime === 'GST' ? (
          <>
            <Field id="taxPan" label="Company PAN (optional)" error={err('tax.pan')} hint="10 characters; it is also inside the GSTIN">
              <Input id="taxPan" value={profile.tax.pan ?? ''} maxLength={10} onChange={(e) => setIn('tax', 'pan', e.target.value.toUpperCase())} {...aria('tax.pan')} />
            </Field>
            <Field id="taxLegalName" label="Legal name as registered for GST (optional)" error={err('tax.legalName')} hint="Printed on e-invoices and e-way bills">
              <Input id="taxLegalName" value={profile.tax.legalName ?? ''} maxLength={200} onChange={(e) => setIn('tax', 'legalName', e.target.value)} {...aria('tax.legalName')} />
            </Field>
          </>
        ) : null}
        <Field id="defaultRate" label="Default tax rate (%)" error={err('tax.defaultRate')}>
          <Input id="defaultRate" type="number" min={0} max={100} step="0.01" value={profile.tax.defaultRate} onChange={(e) => setIn('tax', 'defaultRate', Number(e.target.value))} />
        </Field>
        <Field id="pricesIncludeTax" label="Prices include tax">
          <select id="pricesIncludeTax" className={selectClass} value={profile.tax.pricesIncludeTax ? 'yes' : 'no'} onChange={(e) => setIn('tax', 'pricesIncludeTax', e.target.value === 'yes')}>
            <option value="no">No, tax is added on top</option>
            <option value="yes">Yes, prices include tax</option>
          </select>
        </Field>
        <Field id="costing" label="Inventory costing method" hint="Applied to stores that have no stock movements yet.">
          <select id="costing" className={selectClass} value={profile.operations.costingMethod} onChange={(e) => setIn('operations', 'costingMethod', e.target.value)}>
            <option value="AVERAGE">Weighted average</option>
            <option value="FIFO">First in, first out (FIFO)</option>
          </select>
        </Field>
        <Field id="paymentMethods" label="Default payment methods" hint="Comma separated, for example Cash, UPI, Card">
          <Input
            id="paymentMethods"
            value={profile.operations.paymentMethods.join(', ')}
            onChange={(e) => setIn('operations', 'paymentMethods', e.target.value.split(',').map((s) => s.trim()).filter(Boolean))}
          />
        </Field>
        <Field id="units" label="Units of measurement you use" error={err('operations.units')} hint="Comma separated codes, for example PCS, KG, BOX">
          <Input
            id="units"
            value={profile.operations.units.join(', ')}
            onChange={(e) => setIn('operations', 'units', e.target.value.split(',').map((s) => s.trim().toUpperCase()).filter(Boolean))}
          />
        </Field>
      </fieldset>

      {!readOnly && (
        <div className="flex justify-end">
          <Button type="submit" disabled={save.isPending}>
            {save.isPending ? 'Saving…' : 'Save and continue'}
          </Button>
        </div>
      )}
    </form>
  );
}
