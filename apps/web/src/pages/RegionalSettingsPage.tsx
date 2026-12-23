import { FormEvent, useEffect, useMemo, useState } from 'react';
import { api } from '@/api/client';
import { AppLayout } from '@/components/AppLayout';
import { PageHeader } from '@/components/shared/page-header';
import { FormErrorBanner } from '@/components/shared/form-error-banner';
import { Label } from '@/components/ui/label';
import { getApiErrorMessage } from '@/lib/api-error';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Skeleton } from '@/components/ui/skeleton';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { toast } from 'sonner';
import { translate } from '@/lib/translations';
import { apiData } from '@/lib/api-data';
import { TaxPricingCard } from '@/components/settings/TaxPricingCard';

type Regional = {
  tenant: { locale: string; timeZone: string; accountingCurrency: string; dateStyle: string; numberStyle: string };
  personalOverride: { locale?: string; timeZone?: string };
};
const body = <T,>(response: unknown) => apiData(response as never) as T;

const LOCALES: Array<{ value: string; label: string }> = [
  { value: 'en-IN', label: 'English (India)' },
  { value: 'hi-IN', label: 'Hindi (India)' },
  { value: 'ta-IN', label: 'Tamil (India)' },
  { value: 'te-IN', label: 'Telugu (India)' },
  { value: 'kn-IN', label: 'Kannada (India)' },
  { value: 'ml-IN', label: 'Malayalam (India)' },
  { value: 'mr-IN', label: 'Marathi (India)' },
  { value: 'en-US', label: 'English (United States)' },
  { value: 'en-GB', label: 'English (United Kingdom)' },
  { value: 'en-AE', label: 'English (UAE)' },
  { value: 'en-SG', label: 'English (Singapore)' },
];
const CURRENCIES = ['INR', 'USD', 'EUR', 'GBP', 'AED', 'SGD', 'AUD', 'CAD', 'SAR', 'LKR', 'NPR', 'BDT'];
const DATE_STYLES = [
  { value: 'short', label: 'Short date' },
  { value: 'medium', label: 'Medium date' },
  { value: 'long', label: 'Long date' },
  { value: 'full', label: 'Full date' },
];
const ORG_DEFAULT = '__org__';

function timeZones(): string[] {
  const supported = (Intl as unknown as { supportedValuesOf?: (key: string) => string[] }).supportedValuesOf;
  return supported ? supported('timeZone') : ['Asia/Kolkata', 'Asia/Dubai', 'Asia/Singapore', 'Europe/London', 'America/New_York', 'UTC'];
}

function validTimeZone(value: string): boolean {
  try {
    new Intl.DateTimeFormat('en', { timeZone: value });
    return true;
  } catch {
    return false;
  }
}

/** Options with the current value kept even when it is not in the list. */
const withCurrent = <T extends { value: string }>(options: T[], current: string | undefined, make: (v: string) => T) =>
  current && !options.some((o) => o.value === current) ? [make(current), ...options] : options;

export function RegionalSettingsPage() {
  const [regional, setRegional] = useState<Regional | null>(null);
  const [savingTenant, setSavingTenant] = useState(false);
  const [savingPersonal, setSavingPersonal] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const zones = useMemo(timeZones, []);

  const load = async () => {
    try {
      setRegional(body<Regional>(await api.get('/regional-settings')));
      setLoadError(null);
    } catch (error) {
      setLoadError(getApiErrorMessage(error, 'Could not load regional settings.'));
    }
  };
  useEffect(() => {
    void load();
  }, []);

  if (!regional) {
    return (
      <AppLayout active="Settings">
        <div className="mx-auto max-w-3xl space-y-6">
          <PageHeader title="Regional settings" />
          {loadError ? (
            <FormErrorBanner message={loadError} onRetry={() => void load()} />
          ) : (
            <div className="space-y-4" role="status" aria-label="Loading regional settings">
              <Skeleton className="h-56 w-full rounded-xl" />
              <Skeleton className="h-40 w-full rounded-xl" />
            </div>
          )}
        </div>
      </AppLayout>
    );
  }

  const tenant = regional.tenant;
  const personal = regional.personalOverride;
  const lang = personal.locale ?? tenant.locale;
  const tenantZoneOk = validTimeZone(tenant.timeZone);
  const personalZoneOk = !personal.timeZone || validTimeZone(personal.timeZone);
  const setTenant = (patch: Partial<Regional['tenant']>) => setRegional({ ...regional, tenant: { ...tenant, ...patch } });
  const setPersonal = (patch: Partial<Regional['personalOverride']>) =>
    setRegional({ ...regional, personalOverride: { ...personal, ...patch } });
  const localeOptions = withCurrent(LOCALES, tenant.locale, (v) => ({ value: v, label: v }));
  const personalLocaleOptions = withCurrent(LOCALES, personal.locale, (v) => ({ value: v, label: v }));
  const currencyOptions = withCurrent(
    CURRENCIES.map((c) => ({ value: c, label: c })),
    tenant.accountingCurrency,
    (v) => ({ value: v, label: v }),
  );

  const saveTenant = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!tenantZoneOk) return;
    setSavingTenant(true);
    try {
      await api.put('/regional-settings', tenant);
      toast.success('Organisation formats saved.');
      await load();
    } catch (error) {
      toast.error(getApiErrorMessage(error, 'Could not save the organisation formats.'));
    } finally {
      setSavingTenant(false);
    }
  };

  const savePersonal = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!personalZoneOk) return;
    setSavingPersonal(true);
    try {
      await api.put('/me/preferences/regional', personal);
      toast.success('Your display preferences are saved.');
      await load();
    } catch (error) {
      toast.error(getApiErrorMessage(error, 'Could not save your preferences.'));
    } finally {
      setSavingPersonal(false);
    }
  };

  return (
    <AppLayout active="Settings">
      <div className="mx-auto max-w-3xl space-y-6">
        <PageHeader
          title={translate(lang, 'regional.title')}
          description="How dates, numbers and money are shown. Amounts stored in the books do not change."
          breadcrumbs={[{ label: 'Settings', href: '/settings' }, { label: 'Regional formats' }]}
        />
        <datalist id="time-zones">
          {zones.map((z) => (
            <option key={z} value={z} />
          ))}
        </datalist>

        <Card>
          <CardHeader>
            <CardTitle className="text-base">Organisation formats</CardTitle>
          </CardHeader>
          <CardContent>
            <form onSubmit={saveTenant} className="grid gap-4 sm:grid-cols-2">
              <div className="space-y-1">
                <Label htmlFor="tenant-locale">Language and region</Label>
                <Select value={tenant.locale} onValueChange={(v) => setTenant({ locale: v })}>
                  <SelectTrigger id="tenant-locale">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {localeOptions.map((o) => (
                      <SelectItem key={o.value} value={o.value}>
                        {o.label}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-1">
                <Label htmlFor="tenant-time-zone">Time zone</Label>
                <Input
                  id="tenant-time-zone"
                  list="time-zones"
                  value={tenant.timeZone}
                  onChange={(e) => setTenant({ timeZone: e.target.value })}
                  aria-invalid={!tenantZoneOk || undefined}
                  aria-describedby={tenantZoneOk ? undefined : 'tenant-time-zone-error'}
                />
                {!tenantZoneOk ? (
                  <p id="tenant-time-zone-error" className="text-xs text-destructive">
                    Pick a time zone from the list, such as Asia/Kolkata.
                  </p>
                ) : null}
              </div>
              <div className="space-y-1">
                <Label htmlFor="tenant-currency">Accounting currency</Label>
                <Select value={tenant.accountingCurrency} onValueChange={(v) => setTenant({ accountingCurrency: v })}>
                  <SelectTrigger id="tenant-currency">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {currencyOptions.map((o) => (
                      <SelectItem key={o.value} value={o.value}>
                        {o.label}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-1">
                <Label htmlFor="tenant-date-style">Date format</Label>
                <Select value={tenant.dateStyle} onValueChange={(v) => setTenant({ dateStyle: v })}>
                  <SelectTrigger id="tenant-date-style">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {DATE_STYLES.map((o) => (
                      <SelectItem key={o.value} value={o.value}>
                        {o.label}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <div className="flex justify-end max-md:*:w-full sm:col-span-2">
                <Button type="submit" disabled={!tenantZoneOk} loading={savingTenant} loadingLabel="Saving…">
                  {translate(lang, 'regional.save')}
                </Button>
              </div>
            </form>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle className="text-base">{translate(lang, 'regional.personal')}</CardTitle>
          </CardHeader>
          <CardContent>
            <form onSubmit={savePersonal} className="grid gap-4 sm:grid-cols-2">
              <div className="space-y-1">
                <Label htmlFor="personal-locale">Your language and region</Label>
                <Select
                  value={personal.locale ?? ORG_DEFAULT}
                  onValueChange={(v) => setPersonal({ locale: v === ORG_DEFAULT ? undefined : v })}
                >
                  <SelectTrigger id="personal-locale">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value={ORG_DEFAULT}>Same as organisation</SelectItem>
                    {personalLocaleOptions.map((o) => (
                      <SelectItem key={o.value} value={o.value}>
                        {o.label}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-1">
                <Label htmlFor="personal-time-zone">Your time zone</Label>
                <Input
                  id="personal-time-zone"
                  list="time-zones"
                  placeholder={`Same as organisation (${tenant.timeZone})`}
                  value={personal.timeZone ?? ''}
                  onChange={(e) => setPersonal({ timeZone: e.target.value || undefined })}
                  aria-invalid={!personalZoneOk || undefined}
                  aria-describedby={personalZoneOk ? undefined : 'personal-time-zone-error'}
                />
                {!personalZoneOk ? (
                  <p id="personal-time-zone-error" className="text-xs text-destructive">
                    Pick a time zone from the list, or leave it blank.
                  </p>
                ) : null}
              </div>
              <p className="text-xs text-muted-foreground sm:col-span-2">
                Your choices change only what you see. They cannot change the accounting currency or statutory document settings.
              </p>
              <div className="flex justify-end max-md:*:w-full sm:col-span-2">
                <Button type="submit" disabled={!personalZoneOk} loading={savingPersonal} loadingLabel="Saving…">
                  {translate(lang, 'regional.save')}
                </Button>
              </div>
            </form>
          </CardContent>
        </Card>
        <TaxPricingCard />
      </div>
    </AppLayout>
  );
}
export default RegionalSettingsPage;
