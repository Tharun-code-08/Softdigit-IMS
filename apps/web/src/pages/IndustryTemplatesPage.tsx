import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { AppLayout } from '@/components/AppLayout';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { PageHeader } from '@/components/shared/page-header';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import * as templates from '@/api/industry-templates';
import { toast } from 'sonner';

const sentenceCase = (value: string) => value.replace(/_/g, ' ').toLowerCase().replace(/^\w/, (c) => c.toUpperCase());

export function IndustryTemplatesPage() {
  const qc = useQueryClient();
  const list = useQuery({ queryKey: ['industry-templates'], queryFn: templates.listTemplates });
  const [selected, setSelected] = useState<string>();
  const [acceptedPaths, setAcceptedPaths] = useState<string[]>([]);
  const preview = useMutation({ mutationFn: (key: string) => templates.previewTemplate(key), onSuccess: (result) => setAcceptedPaths(result.changes.map((change) => change.path)), onError: () => toast.error('Preview unavailable') });
  const install = useMutation({ mutationFn: () => templates.installTemplate(selected!, preview.data?.version, acceptedPaths), onSuccess: (result) => { toast.success(`Applied ${result.appliedToDraft.length} modules to drafts`); void qc.invalidateQueries({ queryKey: ['industry-templates'] }); }, onError: () => toast.error('Template could not be applied') });
  return <AppLayout active="Settings"><section className="mx-auto max-w-5xl space-y-5"><PageHeader title="Industry template marketplace" description="Preview and selectively apply reviewed configuration packages. Applying a template changes drafts only; publishing remains explicit." />{list.isLoading && <p role="status" className="text-sm text-muted-foreground">Loading templates…</p>}{list.isError && <p role="alert" className="text-sm text-destructive">Templates could not be loaded. Try again shortly.</p>}{list.data && !list.data.length && <p className="text-sm text-muted-foreground">No industry templates are available yet.</p>}<div className="grid gap-3 md:grid-cols-2">{(list.data ?? []).map((template) => <Card key={template.key} className={selected === template.key ? 'ring-2 ring-primary' : ''}><CardHeader><div className="flex items-center justify-between gap-2"><CardTitle>{template.label}</CardTitle><Badge variant="outline">{template.industry}</Badge></div></CardHeader><CardContent className="space-y-3"><div className="text-sm text-muted-foreground">v{template.version} · {sentenceCase(template.visibility)} · {sentenceCase(template.source)}</div><div className="flex flex-wrap gap-2"><Button variant="outline" onClick={() => { setSelected(template.key); preview.mutate(template.key); }}>Preview changes</Button>{selected === template.key && preview.data?.key === template.key && !preview.isPending ? <Button disabled={!preview.data.valid || install.isPending} onClick={() => install.mutate()}>Apply to drafts</Button> : <span className="self-center text-xs text-muted-foreground">{selected === template.key && preview.isPending ? 'Loading preview…' : 'Preview the changes to apply them.'}</span>}</div></CardContent></Card>)}</div>{preview.data && <Card><CardHeader><CardTitle>Preview: {preview.data.key} v{preview.data.version}</CardTitle></CardHeader><CardContent className="space-y-2"><p className="text-sm">Base published version: {preview.data.baseVersion}. Published configuration will not change.</p>{preview.data.changes.map((change) => <label className="flex cursor-pointer items-center gap-2 rounded border p-2 text-sm break-all" key={change.path}><input type="checkbox" className="h-4 w-4 shrink-0 accent-primary" checked={acceptedPaths.includes(change.path)} onChange={(event) => setAcceptedPaths((current) => event.target.checked ? [...current, change.path] : current.filter((path) => path !== change.path))} />{change.path}</label>)}{preview.data.issues.length > 0 && <div className="text-sm text-destructive">{preview.data.issues.map((issue) => <div key={issue.path}>{issue.path}: {issue.message}</div>)}</div>}</CardContent></Card>}</section></AppLayout>;
}
