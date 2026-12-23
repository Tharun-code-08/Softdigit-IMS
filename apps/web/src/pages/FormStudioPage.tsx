import { useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { AppLayout } from '@/components/AppLayout';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { PageHeader } from '@/components/shared/page-header';
import { getApiErrorMessage } from '@/lib/api-error';
import { toast } from 'sonner';
import * as forms from '@/api/forms';

const selectClass = 'h-9 rounded-md border border-input bg-background px-2 text-sm';
const checkLabelClass = 'inline-flex min-h-9 cursor-pointer items-center gap-1.5 text-xs';

const PRODUCT_FIELDS = ['productCode', 'description', 'uom', 'category', 'hsnCode', 'materialGroup', 'drawingReference', 'brand'];
const makeDefault = (): forms.FormDraft => ({ moduleKey: 'products', formKey: 'product', label: 'Product form', sections: [{ sectionKey: 'general', label: 'General', sortOrder: 0, layout: 'section', fields: PRODUCT_FIELDS.map((fieldKey, sortOrder) => ({ fieldKey, width: 6, required: ['productCode', 'description', 'uom', 'category'].includes(fieldKey), readOnly: false, sortOrder })) }], rules: [] });

/** Field keys read as the labels people see on the form ("hsnCode" → "HSN code"); the key stays visible as secondary text. */
const FIELD_LABELS: Record<string, string> = { uom: 'Unit of measure', hsnCode: 'HSN code' };
const fieldLabel = (key: string): string => {
  if (FIELD_LABELS[key]) return FIELD_LABELS[key];
  const words = key.replace(/([a-z0-9])([A-Z])/g, '$1 $2').replace(/[-_]+/g, ' ').toLowerCase().trim();
  return words ? words[0].toUpperCase() + words.slice(1) : key;
};

export function FormStudioPage() {
  const qc = useQueryClient();
  const [draft, setDraft] = useState<forms.FormDraft>(makeDefault);
  const [selectedVersion, setSelectedVersion] = useState<number>();
  const form = useQuery({ queryKey: ['forms', draft.moduleKey, draft.formKey, selectedVersion], queryFn: () => forms.getForm(draft.moduleKey, draft.formKey, selectedVersion), retry: false });
  const validation = useMutation({ mutationFn: () => forms.validateForm(draft), onSuccess: (result) => result.valid ? toast.success('Form is valid and ready to publish') : toast.error(result.errors.map((error) => error.message).join('; ')), onError: (error) => toast.error(getApiErrorMessage(error, 'The form could not be checked')) });
  const publish = useMutation({ mutationFn: () => forms.publishForm(draft), onSuccess: (result) => { toast.success(`Published version ${result.version}`); void qc.invalidateQueries({ queryKey: ['forms'] }); }, onError: () => toast.error('Form could not be published') });
  const rollback = useMutation({ mutationFn: () => forms.rollbackForm(draft.moduleKey, draft.formKey, selectedVersion ?? 1), onSuccess: () => { toast.success('Rollback published as a new immutable version'); void qc.invalidateQueries({ queryKey: ['forms'] }); }, onError: (error) => toast.error(getApiErrorMessage(error, 'Rollback could not be published')) });
  const loaded = form.data?.version?.schema;
  const versions = useMemo(() => form.data?.version?.version ? [form.data.version.version] : [], [form.data]);
  const moveField = (sectionIndex: number, fieldIndex: number, delta: number) => setDraft((current) => { const sections = current.sections.map((section) => ({ ...section, fields: [...section.fields] })); const fields = sections[sectionIndex].fields; const next = fieldIndex + delta; if (next < 0 || next >= fields.length) return current; [fields[fieldIndex], fields[next]] = [fields[next], fields[fieldIndex]]; fields.forEach((field, index) => { field.sortOrder = index; }); return { ...current, sections }; });

  const formNotFound = (form.error as { response?: { status?: number } } | null)?.response?.status === 404;
  return <AppLayout active="Settings"><section className="mx-auto max-w-5xl space-y-5">
    <PageHeader title="Form studio" description="Arrange tenant forms using published custom fields. The API remains authoritative for validation and permissions." />
    {form.isError && (formNotFound
      ? <p role="status" className="rounded-lg border bg-muted/40 px-4 py-3 text-sm text-muted-foreground">This form has no published version yet. Adjust the default layout below, then publish to create version 1.</p>
      : <p role="alert" className="rounded-lg border border-destructive/30 bg-destructive/5 px-4 py-3 text-sm text-destructive">{getApiErrorMessage(form.error, 'Could not load the published form.')}</p>)}
    <Card><CardHeader><CardTitle>Form identity</CardTitle></CardHeader><CardContent className="grid gap-3 max-md:grid-cols-2 md:grid-cols-3"><div className="space-y-1"><Label htmlFor="form-module-key">Module key</Label><Input id="form-module-key" value={draft.moduleKey} onChange={(event) => setDraft({ ...draft, moduleKey: event.target.value })} /></div><div className="space-y-1"><Label htmlFor="form-key">Form key</Label><Input id="form-key" value={draft.formKey} onChange={(event) => setDraft({ ...draft, formKey: event.target.value })} /></div><div className="space-y-1 max-md:col-span-2"><Label htmlFor="form-label">Label</Label><Input id="form-label" value={draft.label} onChange={(event) => setDraft({ ...draft, label: event.target.value })} /></div></CardContent></Card>
    <Card><CardHeader><CardTitle>Sections and fields</CardTitle></CardHeader><CardContent className="space-y-4">{draft.sections.map((section, sectionIndex) => <div className="rounded border p-3 max-md:border-0 max-md:p-0" key={section.sectionKey}><div className="mb-2 flex flex-wrap items-center justify-between gap-2"><Input className="max-w-sm" aria-label="Section name" value={section.label} onChange={(event) => setDraft({ ...draft, sections: draft.sections.map((item, index) => index === sectionIndex ? { ...item, label: event.target.value } : item) })} /><span className="text-xs text-muted-foreground">Reorder fields with the arrow buttons</span></div>{section.fields.map((field, fieldIndex) => <div className="mb-2 flex flex-wrap items-center gap-2 rounded bg-muted/30 p-2 max-md:grid max-md:grid-cols-[minmax(0,1fr)_auto_auto]" key={field.fieldKey}><span className="min-w-48 text-sm max-md:min-w-0 wrap-anywhere font-medium">{fieldLabel(field.fieldKey)}<span className="ml-2 max-md:ml-0 max-md:block font-mono text-xs font-normal text-muted-foreground">{field.fieldKey}</span></span><select aria-label={`${field.fieldKey} width`} className={`${selectClass} max-md:col-start-1 max-md:row-start-2`} value={field.width} onChange={(event) => setDraft({ ...draft, sections: draft.sections.map((item, index) => index === sectionIndex ? { ...item, fields: item.fields.map((value, i) => i === fieldIndex ? { ...value, width: Number(event.target.value) } : value) } : item) })}>{[3, 4, 6, 8, 12].map((width) => <option key={width} value={width}>{width}/12 width</option>)}</select><label className={checkLabelClass}><input type="checkbox" className="h-4 w-4 accent-primary" checked={field.required} onChange={(event) => setDraft({ ...draft, sections: draft.sections.map((item, index) => index === sectionIndex ? { ...item, fields: item.fields.map((value, i) => i === fieldIndex ? { ...value, required: event.target.checked } : value) } : item) })} /> required</label><label className={checkLabelClass}><input type="checkbox" className="h-4 w-4 accent-primary" checked={field.readOnly} onChange={(event) => setDraft({ ...draft, sections: draft.sections.map((item, index) => index === sectionIndex ? { ...item, fields: item.fields.map((value, i) => i === fieldIndex ? { ...value, readOnly: event.target.checked } : value) } : item) })} /> read-only</label><Button size="sm" variant="outline" className="max-md:col-start-2 max-md:row-start-1 max-md:px-0" aria-label={`Move ${field.fieldKey} up`} disabled={fieldIndex === 0} onClick={() => moveField(sectionIndex, fieldIndex, -1)}><span aria-hidden="true">↑</span></Button><Button size="sm" variant="outline" className="max-md:col-start-3 max-md:row-start-1 max-md:px-0" aria-label={`Move ${field.fieldKey} down`} disabled={fieldIndex === section.fields.length - 1} onClick={() => moveField(sectionIndex, fieldIndex, 1)}><span aria-hidden="true">↓</span></Button></div>)}</div>)}</CardContent></Card>
    <div className="flex flex-wrap gap-2"><Button variant="outline" onClick={() => validation.mutate()} disabled={validation.isPending}>Validate draft</Button><Button onClick={() => publish.mutate()} disabled={publish.isPending}>Publish new version</Button>{versions.map((version) => <Button key={version} variant="outline" onClick={() => { setSelectedVersion(version); if (loaded) setDraft(loaded); }}>Load v{version}</Button>)}<Button variant="outline" disabled={!selectedVersion || rollback.isPending} onClick={() => rollback.mutate()}>Rollback selected version</Button></div>
    <Card><CardHeader><CardTitle>Runtime preview</CardTitle></CardHeader><CardContent className="space-y-4">{draft.sections.map((section) => <div key={section.sectionKey}><h3 className="mb-2 font-medium">{section.label}</h3><div className="grid grid-cols-12 gap-2">{section.fields.map((field) => <div key={field.fieldKey} style={{ gridColumn: `span ${field.width} / span ${field.width}` }} className="rounded border p-2 text-sm"><span>{fieldLabel(field.fieldKey)}</span>{field.required && <><span className="ml-1 text-destructive" aria-hidden="true">*</span><span className="sr-only"> required</span></>}{field.readOnly && <span className="ml-2 text-xs text-muted-foreground">read-only</span>}</div>)}</div></div>)}</CardContent></Card>
    {validation.data && !validation.data.valid && <Card><CardContent className="p-4 text-sm text-destructive">{validation.data.errors.map((error) => <div key={error.path}>{error.path}: {error.message}</div>)}</CardContent></Card>}
  </section></AppLayout>;
}
