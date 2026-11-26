import { FormEvent, useEffect, useState } from 'react';
import { api } from '@/api/client';
import { AppLayout } from '@/components/AppLayout';
import { PageHeader } from '@/components/shared/page-header';
import { Label } from '@/components/ui/label';
import { getApiErrorMessage } from '@/lib/api-error';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { toast } from 'sonner';
import { translate } from '@/lib/translations';
import { apiData } from '@/lib/api-data';
import { TaxPricingCard } from '@/components/settings/TaxPricingCard';

type Regional = { tenant: { locale: string; timeZone: string; accountingCurrency: string; dateStyle: string; numberStyle: string }; personalOverride: { locale?: string; timeZone?: string } };
const body = <T,>(response: any) => apiData(response) as T;

export function RegionalSettingsPage() {
  const [regional, setRegional] = useState<Regional | null>(null);
  const [busy, setBusy] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const load = async () => { try { setRegional(body<Regional>(await api.get('/regional-settings'))); setLoadError(null); } catch (error: any) { setLoadError(getApiErrorMessage(error, 'Could not load regional settings')); } };
  useEffect(() => { void load(); }, []);
  const saveTenant = async (event: FormEvent<HTMLFormElement>) => { event.preventDefault(); if (!regional) return; setBusy(true); try { await api.put('/regional-settings', regional.tenant); toast.success('Tenant regional policy saved.'); await load(); } catch (error: any) { toast.error(getApiErrorMessage(error, 'Could not save tenant policy')); } finally { setBusy(false); } };
  const savePersonal = async (event: FormEvent<HTMLFormElement>) => { event.preventDefault(); if (!regional) return; setBusy(true); try { await api.put('/me/preferences/regional', regional.personalOverride); toast.success('Personal display preferences saved.'); await load(); } catch (error: any) { toast.error(getApiErrorMessage(error, 'Could not save personal preferences')); } finally { setBusy(false); } };
  if (!regional) return <AppLayout active="Settings"><PageHeader title="Regional settings" />{loadError ? <p role="alert" className="text-sm text-destructive">{loadError} <Button variant="link" className="h-auto p-0" onClick={() => void load()}>Retry</Button></p> : <p role="status" className="text-sm text-muted-foreground">Loading regional settings…</p>}</AppLayout>;
  const tenant = regional.tenant; const personal = regional.personalOverride;
  return <AppLayout active="Settings"><div className="mx-auto max-w-3xl space-y-6"><PageHeader title={translate(personal.locale ?? tenant.locale, 'regional.title')} description="Accounting values stay canonical. These settings change presentation and tenant defaults only." /><Card><CardHeader><CardTitle>Tenant policy</CardTitle></CardHeader><CardContent><form onSubmit={saveTenant} className="grid gap-3 sm:grid-cols-2"><div className="space-y-1"><Label htmlFor="tenant-locale">Locale</Label><Input id="tenant-locale" value={tenant.locale} onChange={(e) => setRegional({ ...regional, tenant: { ...tenant, locale: e.target.value } })} placeholder="en-IN" /></div><div className="space-y-1"><Label htmlFor="tenant-time-zone">Time zone</Label><Input id="tenant-time-zone" value={tenant.timeZone} onChange={(e) => setRegional({ ...regional, tenant: { ...tenant, timeZone: e.target.value } })} placeholder="Asia/Kolkata" /></div><div className="space-y-1"><Label htmlFor="tenant-currency">Accounting currency</Label><Input id="tenant-currency" value={tenant.accountingCurrency} maxLength={3} onChange={(e) => setRegional({ ...regional, tenant: { ...tenant, accountingCurrency: e.target.value.toUpperCase() } })} /></div><div className="space-y-1"><Label htmlFor="tenant-date-style">Date format</Label><select id="tenant-date-style" className="h-9 w-full rounded-md border border-input bg-background px-3 text-sm" value={tenant.dateStyle} onChange={(e) => setRegional({ ...regional, tenant: { ...tenant, dateStyle: e.target.value } })}><option value="short">Short date</option><option value="medium">Medium date</option><option value="long">Long date</option><option value="full">Full date</option></select></div><Button disabled={busy} className="sm:col-span-2" type="submit">{translate(personal.locale ?? tenant.locale, 'regional.save')}</Button></form></CardContent></Card><Card><CardHeader><CardTitle>{translate(personal.locale ?? tenant.locale, 'regional.personal')}</CardTitle></CardHeader><CardContent><form onSubmit={savePersonal} className="grid gap-3 sm:grid-cols-2"><div className="space-y-1"><Label htmlFor="personal-locale">Your locale</Label><Input id="personal-locale" placeholder={tenant.locale} value={personal.locale ?? ''} onChange={(e) => setRegional({ ...regional, personalOverride: { ...personal, locale: e.target.value || undefined } })} /></div><div className="space-y-1"><Label htmlFor="personal-time-zone">Your time zone</Label><Input id="personal-time-zone" placeholder={tenant.timeZone} value={personal.timeZone ?? ''} onChange={(e) => setRegional({ ...regional, personalOverride: { ...personal, timeZone: e.target.value || undefined } })} /></div><p className="sm:col-span-2 text-xs text-muted-foreground">Leave blank to use the organisation's setting. Personal preferences cannot change accounting currency or statutory document settings.</p><Button disabled={busy} className="sm:col-span-2" type="submit">{translate(personal.locale ?? tenant.locale, 'regional.save')}</Button></form></CardContent></Card><TaxPricingCard /></div></AppLayout>;
}
export default RegionalSettingsPage;
