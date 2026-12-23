import { useState } from 'react';
import { useForm } from 'react-hook-form';
import { Link } from 'react-router-dom';
import { api } from '@/api/client';
import { TurnstileField } from '@/components/TurnstileField';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { trackEvent } from '@/lib/analytics';
import { getApiErrorMessage } from '@/lib/api-error';
import { cn } from '@/lib/cn';
import { fieldSize, fieldSurface } from '@/lib/field-styles';
import { formResolver } from '@/lib/form-resolver';
import {
  BUSINESS_TYPES,
  CALL_TIMES,
  EMPTY_LEAD_FORM,
  LEAD_FALLBACK_ERROR,
  LEAD_THANKS,
  LEAD_TOO_MANY_REQUESTS,
  buildLeadPayload,
  leadFormSchema,
  type LeadFormValues,
  type LeadSource,
} from '@/lib/talk-to-us';

type TalkToUsFormProps = {
  source: LeadSource;
  /** Where on the site the form is, for the talk_to_us_submit event; `source` when left out. */
  analyticsSource?: string;
  /** Shown on the thank-you screen as a Close button; leave out where there is nothing to close. */
  onClose?: () => void;
  /** Keeps field ids unique when two forms are on one page. */
  idPrefix?: string;
};

function Field({ id, label, required, error, hint, children }: { id: string; label: string; required?: boolean; error?: string; hint?: string; children: React.ReactNode }) {
  return (
    <div className="space-y-1.5">
      <Label htmlFor={id}>
        {label}
        {required ? <span aria-hidden="true" className="text-destructive"> *</span> : <span className="font-normal text-muted-foreground"> (optional)</span>}
      </Label>
      {children}
      {hint && !error ? <p className="text-xs text-muted-foreground">{hint}</p> : null}
      {error ? <p id={`${id}-error`} role="alert" className="text-xs text-destructive">{error}</p> : null}
    </div>
  );
}

/**
 * The "Talk to us" form: a dialog (TalkToUsDialog) and the contact page both show it. A request goes to the
 * public leads endpoint, and the sales team calls back.
 */
export function TalkToUsForm({ source, analyticsSource, onClose, idPrefix = 'lead' }: TalkToUsFormProps) {
  const siteKey = import.meta.env.VITE_TURNSTILE_SITE_KEY?.trim();
  const [turnstileToken, setTurnstileToken] = useState('');
  const [turnstileResetKey, setTurnstileResetKey] = useState(0);
  const [submitError, setSubmitError] = useState('');
  const [sent, setSent] = useState(false);
  const {
    register,
    handleSubmit,
    formState: { errors, isSubmitting },
  } = useForm<LeadFormValues>({ resolver: formResolver(leadFormSchema), defaultValues: EMPTY_LEAD_FORM });

  const id = (name: string) => `${idPrefix}-${name}`;
  const invalid = (name: keyof LeadFormValues) => (errors[name] ? true : undefined);
  const describedBy = (name: keyof LeadFormValues) => (errors[name] ? `${id(name)}-error` : undefined);

  async function submit(values: LeadFormValues) {
    setSubmitError('');
    if (siteKey && !turnstileToken) {
      setSubmitError('Complete the captcha and try again.');
      return;
    }
    try {
      await api.post('/public/leads', buildLeadPayload(values, source, turnstileToken));
      setSent(true);
      // Only a request the API took counts; the event carries where the form was, never what was typed.
      trackEvent('talk_to_us_submit', { source: analyticsSource ?? source });
    } catch (err) {
      // The captcha token was spent by this attempt; get a fresh one.
      setTurnstileResetKey((n) => n + 1);
      const status = (err as { response?: { status?: number } })?.response?.status;
      setSubmitError(status === 429 ? LEAD_TOO_MANY_REQUESTS : getApiErrorMessage(err, LEAD_FALLBACK_ERROR));
    }
  }

  if (sent) {
    return (
      <div role="status" className="space-y-4 rounded-lg border border-emerald-200 bg-emerald-50 p-4 text-sm text-emerald-900 dark:border-emerald-500/30 dark:bg-emerald-500/10 dark:text-emerald-200">
        <p className="font-medium">{LEAD_THANKS}</p>
        {onClose ? <Button type="button" onClick={onClose}>Close</Button> : null}
      </div>
    );
  }

  const select = (name: 'businessType' | 'preferredCall', options: readonly { value: string; label: string }[], placeholder: string) => (
    <select
      id={id(name)}
      aria-invalid={invalid(name)}
      aria-describedby={describedBy(name)}
      className={cn('w-full', fieldSize, fieldSurface)}
      {...register(name)}
    >
      <option value="">{placeholder}</option>
      {options.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
    </select>
  );

  return (
    <form noValidate onSubmit={handleSubmit(submit)} className="space-y-4">
      <div className="grid gap-4 max-md:grid-cols-2 max-md:items-end max-md:*:col-span-2 max-md:[&>:nth-child(7)]:col-span-1 max-md:[&>:nth-child(8)]:col-span-1 sm:grid-cols-2">
        <Field id={id('name')} label="Your name" required error={errors.name?.message}>
          <Input id={id('name')} autoComplete="name" aria-invalid={invalid('name')} aria-describedby={describedBy('name')} {...register('name')} />
        </Field>
        <Field id={id('businessName')} label="Business name" required error={errors.businessName?.message}>
          <Input id={id('businessName')} autoComplete="organization" aria-invalid={invalid('businessName')} aria-describedby={describedBy('businessName')} {...register('businessName')} />
        </Field>
        <Field id={id('phone')} label="Phone number" required error={errors.phone?.message}>
          <Input id={id('phone')} type="tel" inputMode="tel" autoComplete="tel" placeholder="98765 43210" aria-invalid={invalid('phone')} aria-describedby={describedBy('phone')} {...register('phone')} />
        </Field>
        <Field id={id('email')} label="Email" required error={errors.email?.message}>
          <Input id={id('email')} type="email" autoComplete="email" placeholder="you@example.com" aria-invalid={invalid('email')} aria-describedby={describedBy('email')} {...register('email')} />
        </Field>
        <Field id={id('city')} label="City" error={errors.city?.message}>
          <Input id={id('city')} autoComplete="address-level2" aria-invalid={invalid('city')} aria-describedby={describedBy('city')} {...register('city')} />
        </Field>
        <Field id={id('businessType')} label="Type of business" error={errors.businessType?.message}>
          {select('businessType', BUSINESS_TYPES, 'Choose one')}
        </Field>
        <Field id={id('shops')} label="Number of shops" error={errors.shops?.message}>
          <Input id={id('shops')} inputMode="numeric" aria-invalid={invalid('shops')} aria-describedby={describedBy('shops')} {...register('shops')} />
        </Field>
        <Field id={id('users')} label="Number of users" error={errors.users?.message}>
          <Input id={id('users')} inputMode="numeric" aria-invalid={invalid('users')} aria-describedby={describedBy('users')} {...register('users')} />
        </Field>
        <Field id={id('currentSoftware')} label="Software you use today" error={errors.currentSoftware?.message}>
          <Input id={id('currentSoftware')} placeholder="Tally, Excel, Busy, Marg" aria-invalid={invalid('currentSoftware')} aria-describedby={describedBy('currentSoftware')} {...register('currentSoftware')} />
        </Field>
        <Field id={id('preferredCall')} label="Best time to call" error={errors.preferredCall?.message}>
          {select('preferredCall', CALL_TIMES, 'Any time')}
        </Field>
      </div>
      <Field id={id('message')} label="Anything we should know" error={errors.message?.message}>
        <Textarea id={id('message')} rows={3} aria-invalid={invalid('message')} aria-describedby={describedBy('message')} {...register('message')} />
      </Field>

      {/* A trap for form-filling robots: nobody sees, reaches or hears it, so a person's request sends it empty. */}
      <div aria-hidden="true" className="absolute -left-[9999px] h-0 w-0 overflow-hidden">
        <label>
          Website
          <input type="text" name="website" defaultValue="" tabIndex={-1} autoComplete="off" />
        </label>
      </div>

      <TurnstileField siteKey={siteKey} onToken={setTurnstileToken} resetKey={turnstileResetKey} />

      {submitError ? (
        <div role="alert" className="rounded-md border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700 dark:border-red-500/30 dark:bg-red-500/10 dark:text-red-300">
          {submitError}
        </div>
      ) : null}

      <p className="text-xs text-muted-foreground">
        We use these details only to contact you about SoftdigitIMS. See our{' '}
        <Link to="/privacy" target="_blank" className="font-medium text-primary underline">Privacy Policy</Link>.
      </p>

      <Button type="submit" className="w-full sm:w-auto" disabled={isSubmitting}>
        {isSubmitting ? 'Sending…' : 'Request a call'}
      </Button>
    </form>
  );
}

export default TalkToUsForm;
