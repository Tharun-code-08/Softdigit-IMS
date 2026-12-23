import { ChoiceSelect } from '@/components/shared/choice-select';
import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { toast } from 'sonner';
import { GstinCheck } from '@/components/gst/GstinCheck';
import { PageHeader } from '@/components/shared/page-header';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { useTdsOverview } from '@/hooks/compliance/use-tds';
import { usePartyTax, useUpdatePartyTax, type PartyTaxChange, type PartyTaxFilter, type PartyTaxKind, type PartyTaxRow } from '@/hooks/compliance/use-party-tax';
import { getApiErrorMessage } from '@/lib/api-error';
import { hasPermission } from '@/lib/permissions';
import { useAuthStore } from '@/store/authStore';
import { STATE_LABELS } from './PartyGstinsPage';

/**
 * Party tax identity: every customer's and supplier's GSTIN and PAN, and the TDS section of each supplier, in one list
 * for whoever does the tax work. The GSTIN and PAN can also be set on the customer and supplier forms (both ways);
 * the TDS section is set only here. A party with no GSTIN is B2C on every new invoice, so those are counted and can
 * be listed.
 */

const PAN_PATTERN = /^[A-Za-z]{5}\d{4}[A-Za-z]$/;

const PARTIES: { value: PartyTaxKind; label: string }[] = [
  { value: 'all', label: 'All' },
  { value: 'customers', label: 'Customers' },
  { value: 'suppliers', label: 'Suppliers' },
];

function partyLink(row: PartyTaxRow) {
  return `${row.partyType === 'CUSTOMER' ? '/customers' : '/suppliers'}?record=${encodeURIComponent(row.partyId)}`;
}

function PartyTaxLine({ row, canEdit, sections }: { row: PartyTaxRow; canEdit: boolean; sections: { id: string; code: string; name: string }[] }) {
  const update = useUpdatePartyTax();
  const [taxId, setTaxId] = useState(row.taxId ?? '');
  const [pan, setPan] = useState(row.pan ?? '');
  const [section, setSection] = useState(row.tdsSection?.id ?? '');

  // A saved row (or a refetch) starts the line again from what is stored.
  useEffect(() => {
    setTaxId(row.taxId ?? '');
    setPan(row.pan ?? '');
    setSection(row.tdsSection?.id ?? '');
  }, [row.taxId, row.pan, row.tdsSection?.id]);

  const taxIdTrimmed = taxId.trim().toUpperCase();
  const panTrimmed = pan.trim().toUpperCase();
  const panInvalid = panTrimmed !== '' && !PAN_PATTERN.test(panTrimmed);
  const change: PartyTaxChange = {};
  if (taxIdTrimmed !== (row.taxId ?? '').toUpperCase()) change.taxId = taxIdTrimmed === '' ? null : taxIdTrimmed;
  if (panTrimmed !== (row.pan ?? '').toUpperCase()) change.pan = panTrimmed === '' ? null : panTrimmed;
  if (row.partyType === 'SUPPLIER' && section !== (row.tdsSection?.id ?? '')) change.tdsSectionId = section === '' ? null : section;
  const dirty = Object.keys(change).length > 0;
  // The active sections, and the supplier's own when it has since been switched off.
  const options = row.tdsSection && !sections.some((s) => s.id === row.tdsSection!.id) ? [...sections, row.tdsSection] : sections;

  const save = () =>
    update.mutate(
      { row, change },
      {
        onSuccess: () => toast.success(`Tax details saved for ${row.partyName}`),
        onError: (error) => toast.error(getApiErrorMessage(error, 'Could not save the tax details')),
      },
    );

  return (
    <tr className="border-b border-border/60 align-top last:border-0">
      <td className="px-3 py-2">
        <Link className="font-medium text-primary hover:underline" to={partyLink(row)}>
          {row.partyName}
        </Link>
        <span className="block text-xs text-muted-foreground">
          {row.partyType === 'CUSTOMER' ? 'Customer' : 'Supplier'}
          {row.partyCode ? ` · ${row.partyCode}` : ''}
        </span>
      </td>
      <td className="px-3 py-2">
        <Input
          aria-label={`GSTIN for ${row.partyName}`}
          className="h-9 w-44 font-mono uppercase"
          maxLength={15}
          placeholder="None"
          value={taxId}
          readOnly={!canEdit}
          onChange={(e) => setTaxId(e.target.value)}
        />
        {canEdit && taxIdTrimmed ? (
          <div className="mt-1">
            <GstinCheck gstin={taxIdTrimmed} onUse={(d) => setPan((p) => (p.trim() ? p : d.gstin.slice(2, 12)))} />
          </div>
        ) : null}
      </td>
      <td className="px-3 py-2">
        <Badge variant={row.state === 'NONE' ? 'outline' : row.state === 'ACTIVE' ? 'secondary' : row.state === 'UNCHECKED' ? 'outline' : 'destructive'}>
          {row.state === 'NONE' ? (row.partyType === 'CUSTOMER' ? 'No GSTIN: B2C' : 'No GSTIN') : STATE_LABELS[row.state]}
        </Badge>
        {row.legalName ? <span className="block max-w-[12rem] truncate max-md:max-w-36 text-xs text-muted-foreground">{row.legalName}</span> : null}
      </td>
      <td className="px-3 py-2">
        <Input
          aria-label={`PAN for ${row.partyName}`}
          className="h-9 w-32 font-mono uppercase"
          maxLength={10}
          placeholder="None"
          value={pan}
          readOnly={!canEdit}
          aria-invalid={panInvalid || undefined}
          onChange={(e) => setPan(e.target.value)}
        />
        {panInvalid ? <span className="block text-xs text-destructive">5 letters, 4 digits, a letter</span> : null}
      </td>
      <td className="px-3 py-2">
        {row.partyType === 'SUPPLIER' ? (
          <ChoiceSelect
            aria-label={`TDS section for ${row.partyName}`}
            emptyLabel="None: no TDS"
            disabled={!canEdit}
            value={section}
            onValueChange={(next) => setSection(next)}
            options={options.map((s) => ({ value: s.id, label: `${s.code} ${s.name}` }))}
          />
        ) : (
          <span className="text-xs text-muted-foreground">—</span>
        )}
      </td>
      <td className="px-3 py-2 text-right">
        {canEdit ? (
          <Button size="sm" variant={dirty ? 'default' : 'outline'} disabled={!dirty || panInvalid || update.isPending} onClick={save} aria-label={`Save ${row.partyName}`}>
            {update.isPending ? 'Saving…' : 'Save'}
          </Button>
        ) : null}
      </td>
    </tr>
  );
}

export function PartyTaxIdentityPage() {
  const user = useAuthStore((s) => s.user);
  const canEdit = hasPermission(user, 'compliance:write');
  const [party, setParty] = useState<PartyTaxKind>('all');
  const [filter, setFilter] = useState<PartyTaxFilter>('all');
  const [typed, setTyped] = useState('');
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(1);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      setSearch(typed);
      setPage(1);
    }, 300);
    return () => window.clearTimeout(timer);
  }, [typed]);

  const list = usePartyTax({ party, filter, search, page });
  // TDS sections: none for a company without them, so a supplier's picker then offers only "None".
  const sections = useTdsOverview({ quiet: true }).data?.sections.filter((s) => s.isActive) ?? [];
  const data = list.data;

  return (
    <div className="space-y-6">
      <PageHeader
        title="Party tax identity"
        description="Each customer's and supplier's GSTIN and PAN, and the TDS section of each supplier. You can also set the GSTIN and PAN on the customer and supplier forms. A party with no GSTIN is billed as a consumer (B2C) on a new invoice."
      >
        <Button asChild variant="outline">
          <Link to="/compliance/gst/parties">GSTIN status</Link>
        </Button>
      </PageHeader>

      <div className="flex flex-wrap items-center gap-2">
        <div className="m-chip-row max-md:w-screen md:contents">
        <div className="flex gap-2 max-md:[&>button]:min-h-[38px]" role="group" aria-label="Show parties">
          {PARTIES.map((p) => (
            <Button key={p.value} size="sm" variant={party === p.value ? 'default' : 'outline'} aria-pressed={party === p.value} onClick={() => { setParty(p.value); setPage(1); }}>
              {p.label}
            </Button>
          ))}
        </div>
        <Button type="button" size="sm" variant={filter === 'missing' ? 'default' : 'outline'} aria-pressed={filter === 'missing'} onClick={() => { setFilter((f) => (f === 'missing' ? 'all' : 'missing')); setPage(1); }}>
          No GSTIN
          {data ? <Badge variant="secondary" className="ml-2" data-testid="missing-gstin-count">{data.summary.missingGstin}</Badge> : null}
        </Button>
        <Button type="button" size="sm" variant={filter === 'problems' ? 'default' : 'outline'} aria-pressed={filter === 'problems'} onClick={() => { setFilter((f) => (f === 'problems' ? 'all' : 'problems')); setPage(1); }}>
          GSTIN has a problem
          {data ? <Badge variant="secondary" className="ml-2" data-testid="problem-gstin-count">{data.summary.problems}</Badge> : null}
        </Button>
        </div>
        <Input aria-label="Search parties" className="h-9 w-64 max-md:order-first max-md:w-full" placeholder="Search name, code, GSTIN or PAN" value={typed} onChange={(e) => setTyped(e.target.value)} />
      </div>

      {list.isLoading ? (
        <p className="text-sm text-muted-foreground">Loading…</p>
      ) : list.error ? (
        <p role="alert" className="text-sm text-destructive">{getApiErrorMessage(list.error, 'Could not load the parties')}</p>
      ) : !data?.items.length ? (
        <p className="text-sm text-muted-foreground">
          {filter === 'missing' ? 'Every party has a GSTIN.' : filter === 'problems' ? 'No party has a cancelled, suspended, unknown or mistyped GSTIN.' : search.trim() ? 'No party matches this search.' : 'No customers or suppliers yet.'}
        </p>
      ) : (
        <>
          <div className="overflow-x-auto rounded-lg border border-border bg-card">
            <table className="w-full min-w-[60rem] text-sm" data-testid="party-tax">
              <thead className="border-b border-border text-left text-xs text-muted-foreground">
                <tr>
                  <th className="px-3 py-2 font-medium">Party</th>
                  <th className="px-3 py-2 font-medium">GSTIN</th>
                  <th className="px-3 py-2 font-medium">Status</th>
                  <th className="px-3 py-2 font-medium">PAN</th>
                  <th className="px-3 py-2 font-medium">TDS section</th>
                  <th className="px-3 py-2"><span className="sr-only">Save</span></th>
                </tr>
              </thead>
              <tbody>
                {data.items.map((row) => (
                  <PartyTaxLine key={`${row.partyType}-${row.partyId}`} row={row} canEdit={canEdit} sections={sections} />
                ))}
              </tbody>
            </table>
          </div>
          {data.meta.totalPages > 1 ? (
            <div className="flex items-center justify-between text-sm text-muted-foreground">
              <span>Page {data.meta.page} of {data.meta.totalPages} · {data.meta.total} parties</span>
              <span className="flex gap-2">
                <Button size="sm" variant="outline" disabled={page <= 1} onClick={() => setPage((p) => p - 1)}>Previous</Button>
                <Button size="sm" variant="outline" disabled={page >= data.meta.totalPages} onClick={() => setPage((p) => p + 1)}>Next</Button>
              </span>
            </div>
          ) : null}
        </>
      )}
    </div>
  );
}

export default PartyTaxIdentityPage;
