import { FormEvent, useEffect, useState } from 'react';
import { api } from '@/api/client';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { toast } from 'sonner';
import { translate } from '@/lib/translations';
import { apiData } from '@/lib/api-data';

type Regional = { tenant: { locale: string; timeZone: string; accountingCurrency: string; dateStyle: string; numberStyle: string }; personalOverride: { locale?: string; timeZone?: string } };
const body = <T,>(response: any) => apiData(response) as T;

export function RegionalSettingsPage() {
  const [regional, setRegional] = useState<Regional | null>(null);
  const [busy, setBusy] = useState(false);
  const load = async () => { try { setRegional(body<Regional>(await api.get('/regional-settings'))); } catch (error: any) { toast.error(error?.response?.data?.message ?? 'Could not load regional settings'); } };
  useEffect(() => { void load(); }, []);
  const saveTenant = async (event: FormEvent<HTMLFormElement>) => { event.preventDefault(); if (!regional) return; setBusy(true); try { await api.put('/regional-settings', regional.tenant); toast.success('Tenant regional policy saved.'); await load(); } catch (error: any) { toast.error(error?.response?.data?.message ?? 'Could not save tenant policy'); } finally { setBusy(false); } };
  const savePersonal = async (event: FormEvent<HTMLFormElement>) => { event.preventDefault(); if (!regional) return; setBusy(true); try { await api.put('/me/preferences/regional', regional.personalOverride); toast.success('Personal display preferences saved.'); await load(); } catch (error: any) { toast.error(error?.response?.data?.message ?? 'Could not save personal preferences'); } finally { setBusy(false); } };
  if (!regional) return <div className="p-6 text-sm text-muted-foreground">Loading regional settings…</div>;
  const tenant = regional.tenant; const personal = regional.personalOverride;
  return <div className="mx-auto max-w-3xl space-y-6 p-6"><div><p className="text-sm text-muted-foreground">Organisation</p><h1 className="text-2xl font-semibold">{translate(personal.locale ?? tenant.locale, 'regional.title')}</h1><p className="text-sm text-muted-foreground">Accounting values stay canonical. These settings change presentation and tenant defaults only.</p></div><Card><CardHeader><CardTitle>Tenant policy</CardTitle></CardHeader><CardContent><form onSubmit={saveTenant} className="grid gap-3 sm:grid-cols-2"><Input value={tenant.locale} onChange={(e) => setRegional({ ...regional, tenant: { ...tenant, locale: e.target.value } })} aria-label="Tenant locale" /><Input value={tenant.timeZone} onChange={(e) => setRegional({ ...regional, tenant: { ...tenant, timeZone: e.target.value } })} aria-label="Tenant time zone" /><Input value={tenant.accountingCurrency} maxLength={3} onChange={(e) => setRegional({ ...regional, tenant: { ...tenant, accountingCurrency: e.target.value.toUpperCase() } })} aria-label="Accounting currency" /><select className="h-10 rounded-md border bg-background px-3" value={tenant.dateStyle} onChange={(e) => setRegional({ ...regional, tenant: { ...tenant, dateStyle: e.target.value } })}><option value="short">Short date</option><option value="medium">Medium date</option><option value="long">Long date</option><option value="full">Full date</option></select><Button disabled={busy} className="sm:col-span-2" type="submit">{translate(personal.locale ?? tenant.locale, 'regional.save')}</Button></form></CardContent></Card><Card><CardHeader><CardTitle>{translate(personal.locale ?? tenant.locale, 'regional.personal')}</CardTitle></CardHeader><CardContent><form onSubmit={savePersonal} className="grid gap-3 sm:grid-cols-2"><Input placeholder={tenant.locale} value={personal.locale ?? ''} onChange={(e) => setRegional({ ...regional, personalOverride: { ...personal, locale: e.target.value || undefined } })} aria-label="Personal locale" /><Input placeholder={tenant.timeZone} value={personal.timeZone ?? ''} onChange={(e) => setRegional({ ...regional, personalOverride: { ...personal, timeZone: e.target.value || undefined } })} aria-label="Personal time zone" /><p className="sm:col-span-2 text-xs text-muted-foreground">Personal preferences cannot change accounting currency or statutory document settings.</p><Button disabled={busy} className="sm:col-span-2" type="submit">{translate(personal.locale ?? tenant.locale, 'regional.save')}</Button></form></CardContent></Card></div>;
}
export default RegionalSettingsPage;
