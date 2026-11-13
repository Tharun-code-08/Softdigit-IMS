import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { AppLayout } from '@/components/AppLayout';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import * as templates from '@/api/industry-templates';
import { toast } from 'sonner';

export function IndustryTemplatesPage() {
  const qc = useQueryClient();
  const list = useQuery({ queryKey: ['industry-templates'], queryFn: templates.listTemplates });
  const [selected, setSelected] = useState<string>();
  const [acceptedPaths, setAcceptedPaths] = useState<string[]>([]);
  const preview = useMutation({ mutationFn: () => templates.previewTemplate(selected!), onSuccess: (result) => setAcceptedPaths(result.changes.map((change) => change.path)), onError: () => toast.error('Preview unavailable') });
  const install = useMutation({ mutationFn: () => templates.installTemplate(selected!, preview.data?.version, acceptedPaths), onSuccess: (result) => { toast.success(`Applied ${result.appliedToDraft.length} modules to drafts`); void qc.invalidateQueries({ queryKey: ['industry-templates'] }); }, onError: () => toast.error('Template could not be applied') });
  return <AppLayout active="Settings"><section className="mx-auto max-w-5xl space-y-5 p-6"><div><h1 className="text-2xl font-semibold">Industry template marketplace</h1><p className="text-sm text-muted-foreground">Preview and selectively apply reviewed configuration packages. Applying a template changes drafts only; publishing remains explicit.</p></div><div className="grid gap-3 md:grid-cols-2">{(list.data ?? []).map((template) => <Card key={template.key} className={selected === template.key ? 'ring-2 ring-primary' : ''}><CardHeader><div className="flex items-center justify-between"><CardTitle>{template.label}</CardTitle><Badge variant="outline">{template.industry}</Badge></div></CardHeader><CardContent className="space-y-3"><div className="text-sm text-muted-foreground">v{template.version} · {template.visibility.toLowerCase()} · {template.source}</div><div className="flex gap-2"><Button variant="outline" onClick={() => { setSelected(template.key); preview.mutate(); }}>Preview changes</Button><Button disabled={selected !== template.key || !preview.data?.valid || install.isPending} onClick={() => install.mutate()}>Apply to drafts</Button></div></CardContent></Card>)}</div>{preview.data && <Card><CardHeader><CardTitle>Preview: {preview.data.key} v{preview.data.version}</CardTitle></CardHeader><CardContent className="space-y-2"><p className="text-sm">Base published version: {preview.data.baseVersion}. Published configuration will not change.</p>{preview.data.changes.map((change) => <label className="flex items-center gap-2 rounded border p-2 text-sm" key={change.path}><input type="checkbox" checked={acceptedPaths.includes(change.path)} onChange={(event) => setAcceptedPaths((current) => event.target.checked ? [...current, change.path] : current.filter((path) => path !== change.path))} />{change.path}</label>)}{preview.data.issues.length > 0 && <div className="text-sm text-destructive">{preview.data.issues.map((issue) => <div key={issue.path}>{issue.path}: {issue.message}</div>)}</div>}</CardContent></Card>}</section></AppLayout>;
}
