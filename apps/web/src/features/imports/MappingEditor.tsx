import { useMemo, useState, type FormEvent } from 'react';
import { toast } from 'sonner';
import { useImportRows, useMappingProfiles, useSaveMapping, type ColumnMapping, type ImportDetail } from '@/api/imports';
import { apiError } from '@/api/onboarding';
import { useShops } from '@/hooks/use-shops';
import { FormErrorBanner } from '@/components/shared';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { getApiErrorMessage } from '@/lib/api-error';

const selectClass = 'h-9 w-full rounded-md border border-input bg-background px-2 text-sm';
const CONFIDENCE: Record<string, { label: string; tone: 'success' | 'info' | 'warning' }> = {
  exact: { label: 'Exact match', tone: 'success' },
  alias: { label: 'Recognised', tone: 'success' },
  similar: { label: 'Similar name, check it', tone: 'warning' },
};

/**
 * Column mapping: each system field is fed by one spreadsheet column (or none).
 * Suggestions come from the server; the user can change any of them, ignore
 * columns, and save the result as a reusable profile. The server checks the
 * mapping again (required fields, repeated columns, incompatible types).
 */
export function MappingEditor({ job, onSaved }: { job: ImportDetail; onSaved: () => void }) {
  const headers = job.headers ?? [];
  const fields = job.domainDefinition.fields;
  const [mapping, setMapping] = useState<ColumnMapping>(() => ({ ...(job.mapping ?? {}) }));
  const [profileName, setProfileName] = useState('');
  const [shopId, setShopId] = useState(job.options.defaultShopId ?? '');
  const [effectiveDate, setEffectiveDate] = useState(job.options.effectiveDate ?? '');
  const [problems, setProblems] = useState<{ field?: string; message: string }[]>([]);
  const save = useSaveMapping(job.id);
  const sample = useImportRows(job.id, {}, true);
  const shops = useShops();
  const profiles = useMappingProfiles(job.domain);
  const suggestions = useMemo(() => new Map((job.suggestions ?? []).map((s) => [s.field, s])), [job.suggestions]);

  const used = new Map<number, string>();
  for (const [field, column] of Object.entries(mapping)) if (column !== null && column !== undefined) used.set(column, field);
  const ignored = headers.map((h, i) => ({ h, i })).filter(({ i }) => !used.has(i));
  const missing = fields.filter((f) => f.required && (mapping[f.key] === null || mapping[f.key] === undefined));
  const sampleValues = (column: number | null | undefined) =>
    column === null || column === undefined ? [] : (sample.data?.items ?? []).slice(0, 3).map((r) => r.raw[column] ?? '').filter(Boolean);
  const fieldError = (key: string) => problems.find((p) => p.field === key)?.message;

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    setProblems([]);
    try {
      await save.mutateAsync({ mapping, profileName: profileName.trim() || undefined, defaultShopId: shopId || null, effectiveDate: effectiveDate || null });
      toast.success('Mapping saved; validating your rows');
      onSaved();
    } catch (err) {
      const e = apiError(err);
      if (e.code === 'INVALID_MAPPING') setProblems((e.details?.problems as { field?: string; message: string }[]) ?? [{ message: e.message ?? 'Invalid mapping' }]);
      else setProblems([{ message: getApiErrorMessage(err, 'Could not save the mapping') }]);
    }
  };

  return (
    <form onSubmit={submit} className="space-y-4">
      {problems.length > 0 && <FormErrorBanner message={problems.map((p) => p.message).join(' · ')} />}
      <div className="relative overflow-x-auto rounded-lg border">
        <table className="w-full text-sm">
          <thead className="bg-muted/50 text-left">
            <tr>
              <th scope="col" className="p-2">System field</th>
              <th scope="col" className="p-2">Spreadsheet column</th>
              <th scope="col" className="p-2">Sample values</th>
            </tr>
          </thead>
          <tbody>
            {fields.map((f) => {
              const suggestion = suggestions.get(f.key);
              const confidence = suggestion && suggestion.column === mapping[f.key] ? CONFIDENCE[suggestion.confidence] : undefined;
              const err = fieldError(f.key);
              return (
                <tr key={f.key} className="border-t align-top">
                  <td className="p-2">
                    <label htmlFor={`map-${f.key}`} className="font-medium">
                      {f.label} {f.required && <span className="text-destructive" aria-label="required">*</span>}
                    </label>
                    <p className="text-xs text-muted-foreground">{f.description}</p>
                  </td>
                  <td className="w-64 p-2">
                    <select
                      id={`map-${f.key}`}
                      className={selectClass}
                      value={mapping[f.key] ?? ''}
                      aria-invalid={!!err || undefined}
                      onChange={(e) => setMapping((m) => ({ ...m, [f.key]: e.target.value === '' ? null : Number(e.target.value) }))}
                    >
                      <option value="">— Not imported —</option>
                      {headers.map((h, i) => (
                        <option key={i} value={i} disabled={used.has(i) && used.get(i) !== f.key}>
                          {h}
                          {used.has(i) && used.get(i) !== f.key ? ' (used)' : ''}
                        </option>
                      ))}
                    </select>
                    {confidence && <Badge className="mt-1" variant={confidence.tone}>{confidence.label}</Badge>}
                    {err && <p className="mt-1 text-xs text-destructive" role="alert">{err}</p>}
                  </td>
                  <td className="p-2 text-xs text-muted-foreground">{sampleValues(mapping[f.key]).join(' · ') || '—'}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      {ignored.length > 0 && <p className="text-sm text-muted-foreground">Ignored columns: {ignored.map(({ h }) => h).join(', ')}</p>}
      {missing.length > 0 && <p className="text-sm text-destructive" role="status">Still to map: {missing.map((f) => f.label).join(', ')}</p>}

      <div className="grid gap-4 sm:grid-cols-3">
        <div className="space-y-1.5">
          <Label htmlFor="map-shop">Default store</Label>
          <select id="map-shop" className={selectClass} value={shopId} onChange={(e) => setShopId(e.target.value)}>
            <option value="">None</option>
            {(shops.data ?? []).filter((s) => s.isActive).map((s) => (
              <option key={s.id} value={s.id}>
                {s.shopName} ({s.shopNumber})
              </option>
            ))}
          </select>
        </div>
        {(job.domain === 'OPENING_STOCK' || job.domain === 'OPENING_BALANCES') && (
          <div className="space-y-1.5">
            <Label htmlFor="map-date">Opening date</Label>
            <Input id="map-date" type="date" value={effectiveDate} onChange={(e) => setEffectiveDate(e.target.value)} />
          </div>
        )}
        <div className="space-y-1.5">
          <Label htmlFor="map-profile">Save as mapping profile (optional)</Label>
          <Input id="map-profile" value={profileName} maxLength={80} placeholder={profiles.data?.length ? `e.g. ${profiles.data[0].name}` : 'e.g. Tally export'} onChange={(e) => setProfileName(e.target.value)} />
          {job.mappingProfileId && <p className="text-xs text-muted-foreground">Suggestions used a saved profile (version {job.mappingProfileVersion}).</p>}
        </div>
      </div>
      <div className="flex justify-end">
        <Button type="submit" disabled={save.isPending || missing.length > 0}>
          {save.isPending ? 'Saving…' : 'Validate rows'}
        </Button>
      </div>
    </form>
  );
}
