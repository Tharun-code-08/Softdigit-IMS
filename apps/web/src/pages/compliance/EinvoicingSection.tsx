import { useState } from 'react';
import { Link } from 'react-router-dom';
import { toast } from 'sonner';
import { EinvoiceBadge } from '@/components/invoices/EinvoiceBadge';
import { LoadingSkeleton } from '@/components/shared/loading-skeleton';
import { QueryErrorLine, QueryState } from '@/components/shared/query-state';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { useUpdateRegistration } from '@/hooks/compliance/use-gst';
import {
  canCancelIrn,
  type Einvoice,
  type EinvoiceStatus,
  type GspProvider,
  IRN_CANCEL_REASONS,
  type IrnCancelReason,
  type PortalRegistration,
  useCancelEinvoice,
  useEinvoices,
  useGenerateEinvoice,
  useGstPortal,
  useRemoveGspCredentials,
  useSaveGspCredentials,
  useSetEinvoicing,
  useSetEwaybills,
  useVerifyGspCredentials,
} from '@/hooks/compliance/use-gst-portal';
import { getApiErrorMessage } from '@/lib/api-error';
import { useConfirm } from '@/hooks/use-confirm';
import { cn } from '@/lib/cn';
import { selectClass } from '../accounting/StatementTable';

const caption = 'block text-xs font-medium text-muted-foreground';
const section = 'space-y-3 rounded-xl border border-border bg-card p-4';
const th = 'py-2 pr-3 font-medium';
const td = 'py-1.5 pr-3 align-top';
const fail = (fallback: string) => (e: unknown) => toast.error(getApiErrorMessage(e, fallback));
const STALE_PENDING_MS = 10 * 60 * 1000;
const DOCUMENT_LABEL: Record<string, string> = { INVOICE: 'Invoice', DEBIT_NOTE: 'Debit note', CREDIT_NOTE: 'Credit note' };
const dateTime = (iso: string | null) => (iso ? new Date(iso).toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short' }) : '—');

/**
 * E-invoicing per GSTIN (accounting roadmap slice 4.5a): the seller details an e-invoice prints, the GST portal
 * provider's credentials (verified by signing in; the password is kept in the vault), the switch, and the e-invoices
 * themselves: failures with their reason to retry, and IRNs that can still be cancelled.
 */
export function EinvoicingSection({ canEdit }: { canEdit: boolean }) {
  const portalQuery = useGstPortal();
  return (
    <section className={section} aria-labelledby="einvoicing-heading">
      <div>
        <h2 id="einvoicing-heading" className="font-semibold">
          GST portal: e-invoices and e-way bills
        </h2>
        <p className="text-sm text-muted-foreground">
          B2B invoices, debit notes and credit notes issued under a GSTIN with e-invoicing on get their IRN from the GST portal right after they are saved.
          With e-way bills on, drafts are generated on the portal from the E-way bills page.
        </p>
      </div>
      <QueryState query={portalQuery} what="GST portal settings" isEmpty={() => false}>
        {(data) => data.registrations.length === 0 ? (
        <p className="text-sm text-muted-foreground">
          No GSTINs yet. Add one under{' '}
          <Link to="/compliance/gst" className="font-medium text-primary underline-offset-4 hover:underline">
            GST setup
          </Link>{' '}
          first.
        </p>
      ) : (
        <>
          {data.providers.length === 0 ? (
            <p className="rounded-md border border-amber-300/60 bg-amber-50 p-3 text-sm text-amber-900 dark:border-amber-500/30 dark:bg-amber-500/10 dark:text-amber-200">
              No GST portal provider is available here yet, so e-invoicing cannot be switched on.
            </p>
          ) : null}
          <div className="space-y-3" data-testid="einvoicing-registrations">
            {data.registrations
              .filter((r) => r.isActive || r.gspProvider)
              .map((r) => (
                <PortalCard key={r.id} registration={r} providers={data.providers} canEdit={canEdit} />
              ))}
          </div>
          <EinvoicesTable canEdit={canEdit} />
        </>
        )}
      </QueryState>
    </section>
  );
}

function PortalCard({ registration: r, providers, canEdit }: { registration: PortalRegistration; providers: GspProvider[]; canEdit: boolean }) {
  const updateRegistration = useUpdateRegistration();
  const save = useSaveGspCredentials();
  const verify = useVerifyGspCredentials();
  const remove = useRemoveGspCredentials();
  const toggle = useSetEinvoicing();
  const toggleEwaybills = useSetEwaybills();
  const [legalName, setLegalName] = useState(r.legalName ?? '');
  const [address, setAddress] = useState(r.address ?? '');
  const [city, setCity] = useState(r.location ?? '');
  const [pincode, setPincode] = useState(r.pincode ?? '');
  const [provider, setProvider] = useState(r.gspProvider ?? providers[0]?.name ?? '');
  const [username, setUsername] = useState(r.gspUsername ?? '');
  const [password, setPassword] = useState('');
  const providerLabel = providers.find((p) => p.name === r.gspProvider)?.label ?? r.gspProvider;
  const detailsChanged = legalName !== (r.legalName ?? '') || address !== (r.address ?? '') || city !== (r.location ?? '') || pincode !== (r.pincode ?? '');

  const saveDetails = () =>
    updateRegistration.mutate(
      { id: r.id, ...(legalName.trim() && legalName.trim() !== (r.legalName ?? '') ? { legalName: legalName.trim() } : {}), address: address.trim(), location: city.trim(), pincode: pincode.trim() },
      { onSuccess: () => toast.success(`${r.gstin}: seller details saved`), onError: fail('Could not save the details') },
    );
  const saveCredentials = () =>
    save.mutate(
      { registrationId: r.id, provider, username: username.trim(), password },
      {
        onSuccess: () => {
          setPassword('');
          toast.success(`${r.gstin}: the GST portal accepted the credentials`);
        },
        onError: fail('The credentials were not saved'),
      },
    );
  const onVerify = () => verify.mutate(r.id, { onSuccess: () => toast.success(`${r.gstin}: credentials verified`), onError: fail('The credentials did not verify') });
  const { confirm, confirmDialog } = useConfirm();
  const onRemove = async () => {
    if (
      !(await confirm({
        title: `Forget the GST portal credentials of ${r.gstin}?`,
        description: 'E-invoicing switches off.',
        confirmLabel: 'Remove credentials',
        variant: 'destructive',
      }))
    )
      return;
    remove.mutate(r.id, { onSuccess: () => toast.success(`${r.gstin}: credentials removed`), onError: fail('Could not remove the credentials') });
  };
  const onToggleEwaybills = (enabled: boolean) =>
    toggleEwaybills.mutate(
      { registrationId: r.id, enabled },
      { onSuccess: () => toast.success(`${r.gstin}: e-way bills on the portal ${enabled ? 'on' : 'off'}`), onError: fail('Could not change e-way bills') },
    );
  const onToggle = (enabled: boolean) =>
    toggle.mutate({ registrationId: r.id, enabled }, { onSuccess: () => toast.success(`${r.gstin}: e-invoicing ${enabled ? 'on' : 'off'}`), onError: fail('Could not change e-invoicing') });

  return (
    <div className="space-y-3 rounded-lg border border-border p-3" data-testid={`portal-${r.gstin}`}>
      {confirmDialog}
      <div className="flex flex-wrap items-center gap-2">
        <span className="font-mono text-sm">{r.gstin}</span>
        <span className="text-sm text-muted-foreground">{r.legalName ?? 'No legal name'}</span>
        <span
          className={cn(
            'rounded-full px-2 py-0.5 text-xs font-medium',
            r.einvoiceEnabled ? 'bg-emerald-100 text-emerald-800 dark:bg-emerald-500/15 dark:text-emerald-300' : 'bg-muted text-muted-foreground',
          )}
        >
          E-invoicing {r.einvoiceEnabled ? 'on' : 'off'}
        </span>
        {r.ewaybillEnabled ? (
          <span className="rounded-full bg-emerald-100 px-2 py-0.5 text-xs font-medium text-emerald-800 dark:bg-emerald-500/15 dark:text-emerald-300">E-way bills on</span>
        ) : null}
        {r.providerTestOnly ? (
          <span className="rounded-full bg-amber-100 px-2 py-0.5 text-xs font-medium text-amber-800 dark:bg-amber-500/15 dark:text-amber-300">Test IRNs only</span>
        ) : null}
        <span className="ml-auto text-xs text-muted-foreground" data-testid={`portal-counts-${r.gstin}`}>
          {r.einvoices.generated} generated · {r.einvoices.pending} pending · {r.einvoices.failed} failed · {r.einvoices.cancelled} cancelled
        </span>
      </div>

      <div className="flex flex-wrap items-end gap-3">
        <label className="space-y-1 text-sm">
          <span className={caption}>Legal name, as registered for GST</span>
          <Input aria-label={`Legal name of ${r.gstin}`} className="w-64" maxLength={200} value={legalName} disabled={!canEdit} onChange={(e) => setLegalName(e.target.value)} />
        </label>
        <label className="space-y-1 text-sm">
          <span className={caption}>Address</span>
          <Input aria-label={`Address of ${r.gstin}`} className="w-full sm:w-72" maxLength={500} value={address} disabled={!canEdit} onChange={(e) => setAddress(e.target.value)} />
        </label>
        <label className="space-y-1 text-sm">
          <span className={caption}>City</span>
          <Input aria-label={`City of ${r.gstin}`} className="w-40" maxLength={100} value={city} disabled={!canEdit} onChange={(e) => setCity(e.target.value)} />
        </label>
        <label className="space-y-1 text-sm">
          <span className={caption}>PIN code</span>
          <Input aria-label={`PIN code of ${r.gstin}`} className="w-28" inputMode="numeric" maxLength={6} value={pincode} disabled={!canEdit} onChange={(e) => setPincode(e.target.value.replace(/\D/g, ''))} />
        </label>
        {canEdit ? (
          <Button variant="outline" onClick={saveDetails} disabled={!detailsChanged || updateRegistration.isPending}>
            Save details
          </Button>
        ) : null}
      </div>

      <div className="space-y-2">
        <p className="text-sm">
          {r.gspUsername ? (
            <>
              GST portal: <strong>{r.gspUsername}</strong> with {providerLabel}
              {r.gspVerifiedAt ? <span className="text-muted-foreground">, verified {dateTime(r.gspVerifiedAt)}</span> : <span className="text-red-700 dark:text-red-300">, not verified</span>}
            </>
          ) : (
            <span className="text-muted-foreground">No GST portal credentials saved.</span>
          )}
        </p>
        {canEdit && providers.length ? (
          <div className="flex flex-wrap items-end gap-3">
            <label className="space-y-1 text-sm">
              <span className={caption}>Provider</span>
              <select aria-label={`GST portal provider for ${r.gstin}`} className={cn(selectClass, 'w-64')} value={provider} onChange={(e) => setProvider(e.target.value)}>
                {providers.map((p) => (
                  <option key={p.name} value={p.name}>
                    {p.label}
                  </option>
                ))}
              </select>
            </label>
            <label className="space-y-1 text-sm">
              <span className={caption}>API user name</span>
              <Input aria-label={`GST portal user name for ${r.gstin}`} className="w-44" maxLength={100} autoComplete="off" value={username} onChange={(e) => setUsername(e.target.value)} />
            </label>
            <label className="space-y-1 text-sm">
              <span className={caption}>Password</span>
              <Input
                aria-label={`GST portal password for ${r.gstin}`}
                className="w-44"
                type="password"
                maxLength={200}
                autoComplete="new-password"
                placeholder={r.gspUsername ? 'Saved; enter to change' : ''}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
              />
            </label>
            <Button onClick={saveCredentials} disabled={!provider || !username.trim() || !password || save.isPending}>
              {save.isPending ? 'Checking…' : 'Save and verify'}
            </Button>
            {r.gspUsername ? (
              <>
                <Button variant="outline" onClick={onVerify} disabled={verify.isPending}>
                  Verify again
                </Button>
                <Button variant="ghost" onClick={() => void onRemove()} disabled={remove.isPending}>
                  Remove
                </Button>
              </>
            ) : null}
          </div>
        ) : null}
      </div>

      {r.missing.length && !r.einvoiceEnabled ? (
        <div className="text-sm" data-testid={`portal-missing-${r.gstin}`}>
          <p className="text-muted-foreground">Before e-invoicing can be switched on:</p>
          <ul className="list-disc pl-5">
            {r.missing.map((m) => (
              <li key={m}>{m}</li>
            ))}
          </ul>
        </div>
      ) : null}
      {canEdit ? (
        <label className="flex items-center gap-2 text-sm">
          <input
            type="checkbox"
            className="h-4 w-4 accent-primary"
            aria-label={`E-invoicing for ${r.gstin}`}
            checked={r.einvoiceEnabled}
            disabled={toggle.isPending || (!r.einvoiceEnabled && r.missing.length > 0)}
            onChange={(e) => onToggle(e.target.checked)}
          />
          Get an IRN for B2B invoices, debit notes and credit notes issued under {r.gstin}
        </label>
      ) : null}
      {canEdit ? (
        <label className="flex items-center gap-2 text-sm">
          <input
            type="checkbox"
            className="h-4 w-4 accent-primary"
            aria-label={`E-way bills for ${r.gstin}`}
            checked={r.ewaybillEnabled}
            disabled={toggleEwaybills.isPending || (!r.ewaybillEnabled && r.ewaybillMissing.length > 0)}
            onChange={(e) => onToggleEwaybills(e.target.checked)}
          />
          Generate e-way bills dispatched under {r.gstin} on the GST portal
        </label>
      ) : null}
    </div>
  );
}

function EinvoicesTable({ canEdit }: { canEdit: boolean }) {
  const [status, setStatus] = useState<EinvoiceStatus | ''>('');
  const einvoicesQuery = useEinvoices({ status });
  const { data: rows = [], isLoading } = einvoicesQuery;
  const generate = useGenerateEinvoice();
  const cancel = useCancelEinvoice();
  const [cancelling, setCancelling] = useState<string | null>(null);
  const [reason, setReason] = useState<IrnCancelReason>('DATA_ENTRY_MISTAKE');
  const [remark, setRemark] = useState('');

  const retry = (e: Einvoice) =>
    generate.mutate(
      { documentType: e.documentType!, documentId: e.documentId! },
      { onSuccess: () => toast.success(`${e.documentNumber}: asked for its IRN again`), onError: fail('Could not ask for the e-invoice') },
    );
  const confirmCancel = (e: Einvoice) =>
    cancel.mutate(
      { id: e.id, reason, remark: remark.trim() },
      {
        onSuccess: () => {
          toast.success(`${e.documentNumber}: IRN cancelled; the document can now be voided`);
          setCancelling(null);
          setRemark('');
        },
        onError: fail('The IRN was not cancelled'),
      },
    );
  const canRetry = (e: Einvoice) => e.status === 'FAILED' || (e.status === 'PENDING' && Date.now() - new Date(e.requestedAt).getTime() > STALE_PENDING_MS);

  return (
    <div className="space-y-2 pt-2">
      <div className="flex flex-wrap items-center gap-3">
        <h3 className="text-sm font-medium">E-invoices</h3>
        <select aria-label="E-invoice status" className={cn(selectClass, 'w-40')} value={status} onChange={(e) => setStatus(e.target.value as EinvoiceStatus | '')}>
          <option value="">All</option>
          <option value="FAILED">Failed</option>
          <option value="PENDING">Pending</option>
          <option value="GENERATED">Generated</option>
          <option value="CANCELLED">Cancelled</option>
        </select>
      </div>
      {einvoicesQuery.isError ? (
        <QueryErrorLine error={einvoicesQuery.error} what="e-invoices" onRetry={() => void einvoicesQuery.refetch()} />
      ) : isLoading ? (
        <LoadingSkeleton rows={3} cols={5} />
      ) : rows.length === 0 ? (
        <p className="text-sm text-muted-foreground">No e-invoices{status ? ` ${status.toLowerCase()}` : ''} yet.</p>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full min-w-[48rem] text-sm" data-testid="einvoices">
            <thead className="border-b border-border text-left text-xs text-muted-foreground">
              <tr>
                <th className={th}>Document</th>
                <th className={th}>GSTIN</th>
                <th className={th}>Status</th>
                <th className={th}>IRN / acknowledgement</th>
                <th className="py-2" />
              </tr>
            </thead>
            <tbody>
              {rows.map((e) => (
                <tr key={e.id} className="border-b border-border/60 last:border-0">
                  <td className={td}>
                    <div>{e.documentNumber}</div>
                    <div className="text-xs text-muted-foreground">{DOCUMENT_LABEL[e.documentType ?? ''] ?? e.documentType}</div>
                  </td>
                  <td className={cn(td, 'font-mono text-xs')}>{e.registration?.gstin ?? '—'}</td>
                  <td className={td}>
                    <EinvoiceBadge status={e.status} long />
                    {e.requests > 1 ? <div className="text-xs text-muted-foreground">asked {e.requests} times</div> : null}
                  </td>
                  <td className={cn(td, 'max-w-[26rem]')}>
                    {e.irn ? (
                      <>
                        <div className="truncate font-mono text-xs" title={e.irn}>
                          {e.irn}
                        </div>
                        <div className="text-xs text-muted-foreground">
                          Ack {e.ackNumber} · {dateTime(e.ackDate)}
                        </div>
                      </>
                    ) : null}
                    {e.errorMessage ? <div className="text-xs text-red-700 dark:text-red-300">{e.errorMessage}</div> : null}
                    {e.status === 'CANCELLED' && e.cancelRemark ? <div className="text-xs text-muted-foreground">Cancelled: {e.cancelRemark}</div> : null}
                    {cancelling === e.id ? (
                      <div className="mt-2 flex flex-wrap items-end gap-2">
                        <select aria-label="Reason for cancelling" className={cn(selectClass, 'w-44')} value={reason} onChange={(ev) => setReason(ev.target.value as IrnCancelReason)}>
                          {IRN_CANCEL_REASONS.map((r) => (
                            <option key={r.value} value={r.value}>
                              {r.label}
                            </option>
                          ))}
                        </select>
                        <Input aria-label="Remark" className="w-48" maxLength={100} placeholder="Why it is cancelled" value={remark} onChange={(ev) => setRemark(ev.target.value)} />
                        <Button size="sm" variant="destructive" onClick={() => confirmCancel(e)} disabled={!remark.trim() || cancel.isPending}>
                          Cancel IRN
                        </Button>
                        <Button size="sm" variant="ghost" onClick={() => setCancelling(null)}>
                          Keep
                        </Button>
                      </div>
                    ) : null}
                  </td>
                  <td className="py-1.5 text-right align-top">
                    {canEdit && canRetry(e) ? (
                      <Button size="sm" variant="outline" onClick={() => retry(e)} disabled={generate.isPending}>
                        Retry
                      </Button>
                    ) : null}
                    {canEdit && canCancelIrn(e) && cancelling !== e.id ? (
                      <Button size="sm" variant="ghost" onClick={() => setCancelling(e.id)}>
                        Cancel IRN
                      </Button>
                    ) : null}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
