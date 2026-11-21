import { useMemo, useState } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { BarChart, Bar, XAxis, YAxis, CartesianGrid, Tooltip, ResponsiveContainer } from 'recharts';
import { Activity, Bot, Brain, GitBranch, PlayCircle, ScrollText, ToggleLeft } from '@/components/ui/icons';
import { toast } from 'sonner';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Tabs, TabsList, TabsTrigger, TabsContent } from '@/components/ui/tabs';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Input } from '@/components/ui/input';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { WorkflowCanvas } from '@/components/workflow/WorkflowCanvas';
import { AppLayout } from '@/components/AppLayout';
import { PageHeader } from '@/components/shared/page-header';
import * as wf from '@/api/workflow-engine';

const money = (n: number) => `₹${(n ?? 0).toLocaleString('en-IN')}`;
const pct = (n: number) => `${n ?? 0}%`;
/** "DELIVERED" / "IN_APP" → "Delivered" / "In-app". */
const ENUM_LABELS: Record<string, string> = { IN_APP: 'In-app', WHATSAPP: 'WhatsApp', SMS: 'SMS' };
const enumLabel = (value: string) => ENUM_LABELS[value] ?? value.replace(/_/g, ' ').toLowerCase().replace(/^\w/, (c) => c.toUpperCase());

function Stat({ label, value, hint }: { label: string; value: string; hint?: string }) {
  return (
    <Card>
      <CardContent className="pt-6">
        <div className="text-sm text-muted-foreground">{label}</div>
        <div className="text-2xl font-semibold">{value}</div>
        {hint && <div className="text-xs text-muted-foreground mt-1">{hint}</div>}
      </CardContent>
    </Card>
  );
}

function OverviewTab() {
  const engagement = useQuery({ queryKey: ['wf', 'engagement'], queryFn: wf.getEngagement });
  const funnel = useQuery({ queryKey: ['wf', 'funnel'], queryFn: wf.getDeliveryFunnel });
  const channels = useQuery({ queryKey: ['wf', 'channels'], queryFn: wf.getChannels });
  const accuracy = useQuery({ queryKey: ['wf', 'accuracy'], queryFn: wf.getAiAccuracy });

  const funnelData = useMemo(
    () => Object.entries(funnel.data?.byState ?? {}).map(([state, count]) => ({ state, count })),
    [funnel.data],
  );

  return (
    <div className="space-y-6">
      <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
        <Stat label="Sent" value={String(engagement.data?.sent ?? 0)} />
        <Stat label="Read rate" value={pct(engagement.data?.readRate ?? 0)} />
        <Stat label="Reply rate" value={pct(engagement.data?.replyRate ?? 0)} />
        <Stat label="Conversion" value={pct(engagement.data?.conversionRate ?? 0)} hint="sent → paid" />
      </div>

      <Card>
        <CardHeader><CardTitle>Delivery funnel</CardTitle></CardHeader>
        <CardContent style={{ height: 260 }}>
          {funnelData.length === 0 ? (
            <div className="flex h-full items-center justify-center text-sm text-muted-foreground">{funnel.isLoading ? 'Loading delivery funnel…' : funnel.isError ? 'The delivery funnel could not be loaded. Try again shortly.' : 'No deliveries yet. The funnel fills in once reminders start sending.'}</div>
          ) : (
          <ResponsiveContainer width="100%" height="100%">
            <BarChart data={funnelData}>
              <CartesianGrid strokeDasharray="3 3" />
              <XAxis dataKey="state" fontSize={12} tickFormatter={enumLabel} />
              <YAxis allowDecimals={false} fontSize={12} />
              <Tooltip labelFormatter={(label) => enumLabel(String(label))} />
              <Bar dataKey="count" name="Messages" fill="hsl(var(--primary))" radius={[4, 4, 0, 0]} />
            </BarChart>
          </ResponsiveContainer>
          )}
        </CardContent>
      </Card>

      <div className="grid md:grid-cols-2 gap-4">
        <Card>
          <CardHeader><CardTitle>Channels</CardTitle></CardHeader>
          <CardContent className="space-y-2">
            {(channels.data ?? []).map((c) => (
              <div key={c.channel} className="flex justify-between text-sm">
                <span>{enumLabel(c.channel)}</span><span className="font-medium tabular-nums">{c.count}</span>
              </div>
            ))}
            {channels.data?.length === 0 && <div className="text-sm text-muted-foreground">No deliveries yet.</div>}
          </CardContent>
        </Card>
        <Stat
          label="AI channel accuracy"
          value={pct(accuracy.data?.accuracy ?? 0)}
          hint={`${accuracy.data?.correct ?? 0}/${accuracy.data?.evaluated ?? 0} correct`}
        />
      </div>
    </div>
  );
}

function PredictiveTab() {
  const portfolio = useQuery({ queryKey: ['wf', 'portfolio'], queryFn: wf.getPortfolioForecast });
  const [invoiceId, setInvoiceId] = useState('');
  const score = useQuery({
    queryKey: ['wf', 'score', invoiceId],
    queryFn: () => wf.getInvoiceScore(invoiceId),
    enabled: false,
  });

  return (
    <div className="space-y-6">
      <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
        <Stat label="Open invoices" value={String(portfolio.data?.invoices ?? 0)} />
        <Stat label="Outstanding" value={money(portfolio.data?.totalOutstanding ?? 0)} />
        <Stat label="Expected recovery" value={money(portfolio.data?.expectedRecovery ?? 0)} />
        <Stat label="Recovery rate" value={pct(Math.round((portfolio.data?.recoveryRate ?? 0) * 100))} />
      </div>

      <Card>
        <CardHeader><CardTitle>Score an invoice</CardTitle></CardHeader>
        <CardContent className="space-y-3">
          <div className="flex gap-2">
            <Input aria-label="Invoice ID" placeholder="Invoice ID" value={invoiceId} onChange={(e) => setInvoiceId(e.target.value)} />
            <Button onClick={() => score.refetch()} disabled={!invoiceId}>Score</Button>
          </div>
          {score.data && (
            <div className="grid gap-4 pt-2 sm:grid-cols-3">
              <Stat label="Payment likelihood" value={pct(Math.round(score.data.paymentLikelihood * 100))} />
              <Stat label="Churn risk" value={pct(Math.round(score.data.churnRisk * 100))} />
              <Stat label="Next best action" value={score.data.nextBestAction.action} hint={score.data.nextBestAction.rationale} />
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  );
}

function AssistantTab() {
  const qc = useQueryClient();
  const actions = useQuery({ queryKey: ['wf', 'assistant'], queryFn: () => wf.listAssistantActions() });
  const [invoiceId, setInvoiceId] = useState('');
  const [tone, setTone] = useState('firm');

  const refresh = () => qc.invalidateQueries({ queryKey: ['wf', 'assistant'] });
  const draft = useMutation({
    mutationFn: () => wf.proposeDraft(invoiceId, tone),
    onSuccess: () => { toast.success('Draft proposed (pending approval)'); refresh(); },
    onError: () => toast.error('Could not create draft'),
  });
  const approve = useMutation({ mutationFn: wf.approveAction, onSuccess: () => { toast.success('Approved'); refresh(); } });
  const reject = useMutation({ mutationFn: wf.rejectAction, onSuccess: () => { toast('Rejected'); refresh(); } });

  return (
    <div className="space-y-6">
      <Card>
        <CardHeader><CardTitle>Propose a draft</CardTitle></CardHeader>
        <CardContent className="flex gap-2">
          <Input aria-label="Invoice ID" placeholder="Invoice ID" value={invoiceId} onChange={(e) => setInvoiceId(e.target.value)} />
          <select aria-label="Tone" className="h-9 rounded-md border border-input bg-background px-2 text-sm" value={tone} onChange={(e) => setTone(e.target.value)}>
            {['friendly', 'reminder', 'firm', 'final', 'escalation'].map((t) => <option key={t}>{t}</option>)}
          </select>
          <Button onClick={() => draft.mutate()} disabled={!invoiceId || draft.isPending}>Propose</Button>
        </CardContent>
      </Card>

      <Card>
        <CardHeader><CardTitle>Proposals (human approval required)</CardTitle></CardHeader>
        <CardContent>
          <Table>
            <TableHeader>
              <TableRow><TableHead>Kind</TableHead><TableHead>Content</TableHead><TableHead>Status</TableHead><TableHead /></TableRow>
            </TableHeader>
            <TableBody>
              {(actions.data ?? []).map((a) => (
                <TableRow key={a.id}>
                  <TableCell><Badge variant="outline">{a.kind}</Badge></TableCell>
                  <TableCell className="max-w-md truncate">{a.content}</TableCell>
                  <TableCell><Badge>{a.status}</Badge></TableCell>
                  <TableCell className="text-right space-x-2">
                    {a.status === 'PENDING' && (
                      <>
                        <Button size="sm" onClick={() => approve.mutate(a.id)}>Approve</Button>
                        <Button size="sm" variant="outline" onClick={() => reject.mutate(a.id)}>Reject</Button>
                      </>
                    )}
                  </TableCell>
                </TableRow>
              ))}
              {actions.data?.length === 0 && (
                <TableRow><TableCell colSpan={4} className="text-sm text-muted-foreground">No proposals.</TableCell></TableRow>
              )}
            </TableBody>
          </Table>
        </CardContent>
      </Card>
    </div>
  );
}

const GRAPH_TEMPLATE = JSON.stringify(
  {
    key: 'invoice-dunning',
    name: 'Custom dunning',
    nodes: [
      { key: 'entry', kind: 'ENTRY' },
      { key: 'remind', kind: 'ACTION', action: { type: 'notify.customer', channel: 'AUTO', tone: 'reminder' } },
      { key: 'wait', kind: 'WAIT', waitHours: 72 },
      { key: 'gate', kind: 'CONDITION', condition: { type: 'invoice.paid' } },
      { key: 'done', kind: 'TERMINAL', terminalReason: 'paid' },
      { key: 'unresolved', kind: 'TERMINAL', terminalReason: 'unresolved' },
    ],
    edges: [
      { from: 'entry', to: 'remind' },
      { from: 'remind', to: 'wait' },
      { from: 'wait', to: 'gate' },
      { from: 'gate', to: 'done', when: true },
      { from: 'gate', to: 'unresolved', when: false },
    ],
  },
  null,
  2,
);

function WorkflowTab() {
  const published = useQuery({ queryKey: ['wf', 'graph'], queryFn: () => wf.getPublishedWorkflow('invoice-dunning') });
  const catalog = useQuery({ queryKey: ['wf', 'catalog'], queryFn: wf.getWorkflowCatalog });
  const versions = useQuery({ queryKey: ['wf', 'versions'], queryFn: () => wf.listWorkflowVersions('invoice-dunning') });
  const sim = useMutation({ mutationFn: () => wf.simulate({ workflowKey: 'invoice-dunning' }) });
  const [debugEntity, setDebugEntity] = useState('');
  const debug = useQuery({ queryKey: ['wf', 'debug', debugEntity], queryFn: () => wf.debugWorkflow('invoice', debugEntity), enabled: false });
  const [draft] = useState(GRAPH_TEMPLATE);
  const nodes = Object.values(published.data?.workflow.nodes ?? {});

  return (
    <div className="space-y-6">
      <Card>
        <CardHeader className="flex flex-row items-center justify-between">
          <CardTitle>invoice-dunning · v{published.data?.version ?? '—'}</CardTitle>
          <Button size="sm" variant="outline" onClick={() => sim.mutate()}>
            <PlayCircle className="w-4 h-4 mr-1" /> Simulate (never paid)
          </Button>
        </CardHeader>
        <CardContent>
          <div className="grid md:grid-cols-2 gap-2">
            {nodes.map((n) => (
              <div key={n.key} className="border rounded p-2 text-sm flex justify-between">
                <span><Badge variant="outline" className="mr-2">{n.kind}</Badge>{n.label ?? n.key}</span>
                <span className="text-muted-foreground">
                  {n.action?.tone ?? (n.waitHours ? `${n.waitHours}h` : n.escalateTo ?? n.terminalReason ?? '')}
                </span>
              </div>
            ))}
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardHeader><CardTitle>Design workflow (drag-and-drop)</CardTitle></CardHeader>
        <CardContent>
          <WorkflowCanvas initial={JSON.parse(draft) as wf.WorkflowGraphDef} />
        </CardContent>
      </Card>

      <Card>
        <CardHeader><CardTitle>Registered node contracts</CardTitle></CardHeader>
        <CardContent className="grid md:grid-cols-3 gap-3 text-sm">
          <div><div className="font-medium mb-1">Triggers</div>{(catalog.data?.triggers ?? []).map((t) => <div key={t.type} className="text-muted-foreground">{t.type} {t.executable ? '· active' : '· catalog only'}</div>)}</div>
          <div><div className="font-medium mb-1">Actions</div>{(catalog.data?.actions ?? []).map((a) => <div key={a.type} className="text-muted-foreground">{a.type} {a.executable === false ? '· deferred' : ''}</div>)}</div>
          <div><div className="font-medium mb-1">Conditions</div>{(catalog.data?.conditions ?? []).map((c) => <div key={c.type} className="text-muted-foreground">{c.type}</div>)}</div>
        </CardContent>
      </Card>

      <Card>
        <CardHeader><CardTitle>Immutable versions</CardTitle></CardHeader>
        <CardContent className="space-y-2">
          {(versions.data?.versions ?? []).map((v) => <div key={v.id} className="flex justify-between border rounded p-2 text-sm"><span>v{v.version} · {v.status}</span><span className="text-muted-foreground">{v.publishedAt ? new Date(v.publishedAt).toLocaleString() : 'draft'}</span></div>)}
          {versions.data?.versions.length === 0 && <div className="text-sm text-muted-foreground">No tenant-specific versions; the system default is active.</div>}
        </CardContent>
      </Card>

      <Card>
        <CardHeader><CardTitle>Execution debugger (PII-safe)</CardTitle></CardHeader>
        <CardContent className="space-y-3">
          <div className="flex gap-2"><Input aria-label="Invoice or entity ID" placeholder="Invoice/entity ID" value={debugEntity} onChange={(e) => setDebugEntity(e.target.value)} /><Button variant="outline" disabled={!debugEntity} onClick={() => debug.refetch()}>Trace run</Button></div>
          {debug.data?.map((step) => <div key={step.id} className="border rounded p-2 text-sm"><div className="flex justify-between"><span><Badge variant="outline">{step.kind}</Badge> {step.nodeKey ?? 'workflow'}</span><span className="text-muted-foreground">{new Date(step.occurredAt).toLocaleString()}</span></div><div className="font-mono text-xs mt-1">{JSON.stringify(step.detail)}</div></div>)}
          {debug.data?.length === 0 && <div className="text-sm text-muted-foreground">No execution steps found for this entity.</div>}
        </CardContent>
      </Card>

      {sim.data && (
        <Card>
          <CardHeader><CardTitle>Simulated timeline (dry run — no messages sent)</CardTitle></CardHeader>
          <CardContent>
            <Table>
              <TableHeader><TableRow><TableHead>Day</TableHead><TableHead>Step</TableHead><TableHead>Detail</TableHead></TableRow></TableHeader>
              <TableBody>
                {sim.data.filter((s) => s.kind !== 'WAIT').map((s, i) => (
                  <TableRow key={i}>
                    <TableCell>{s.day}</TableCell>
                    <TableCell><Badge variant="outline">{s.kind}</Badge> {s.nodeKey}</TableCell>
                    <TableCell className="text-muted-foreground">{s.detail}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </CardContent>
        </Card>
      )}
    </div>
  );
}

function PoliciesTab() {
  const qc = useQueryClient();
  const policies = useQuery({ queryKey: ['wf', 'policies'], queryFn: wf.listPolicies });
  const vocabulary = useQuery({ queryKey: ['wf', 'policy-vocabulary'], queryFn: wf.getPolicyVocabulary });
  const conflicts = useQuery({ queryKey: ['wf', 'policy-conflicts'], queryFn: () => wf.getPolicyConflicts() });
  const [name, setName] = useState('');
  const [scope, setScope] = useState('dunning');
  const [priority, setPriority] = useState('100');
  const [group, setGroup] = useState<'all' | 'any' | 'not'>('all');
  const [fact, setFact] = useState('amount');
  const [op, setOp] = useState('gt');
  const [value, setValue] = useState('100000');
  const [actionName, setActionName] = useState('priority');
  const [actionValue, setActionValue] = useState('CRITICAL');
  const [simAmount, setSimAmount] = useState('100000');
  const selectedScope = vocabulary.data?.scopes.find((s) => s.scope === scope);
  const selectedFact = selectedScope?.facts.find((f) => f.name === fact) ?? selectedScope?.facts[0];
  const effectiveFact = selectedFact?.name ?? fact;
  const selectedAction = vocabulary.data?.actions.find((a) => a.name === actionName);
  const simulation = useMutation({ mutationFn: () => wf.simulatePolicy({ scope, facts: { amount: Number(simAmount) } }) });
  const refresh = () => qc.invalidateQueries({ queryKey: ['wf', 'policies'] });

  const create = useMutation({
    mutationFn: () =>
      wf.createPolicy({
        name,
        scope,
        priority: Number(priority),
        condition: group === 'not' ? { not: { fact: effectiveFact, op, value: selectedFact?.type === 'number' ? Number(value) : value } } : { [group]: [{ fact: effectiveFact, op, value: selectedFact?.type === 'number' ? Number(value) : value }] },
        action: { [actionName]: selectedAction?.type === 'integer' ? Number(actionValue) : selectedAction?.type === 'boolean' ? actionValue === 'true' : actionValue },
      }),
    onSuccess: () => { toast.success('Policy created'); setName(''); refresh(); void conflicts.refetch(); },
    onError: () => toast.error('Invalid policy — check the selected vocabulary values'),
  });
  const toggle = useMutation({
    mutationFn: ({ id, enabled }: { id: string; enabled: boolean }) => wf.updatePolicy(id, { enabled }),
    onSuccess: refresh,
  });
  const remove = useMutation({ mutationFn: wf.deletePolicy, onSuccess: () => { toast('Deleted'); refresh(); } });

  return (
    <div className="space-y-6">
      <Card>
        <CardHeader><CardTitle>New policy (visual rule builder)</CardTitle></CardHeader>
        <CardContent className="space-y-3">
          <div className="flex gap-2">
            <Input aria-label="Policy name" placeholder="Name" value={name} onChange={(e) => setName(e.target.value)} />
            <select aria-label="Scope" className="h-9 rounded-md border border-input bg-background px-2 text-sm" value={scope} onChange={(e) => setScope(e.target.value)}>
              {(vocabulary.data?.scopes ?? []).map((s) => <option key={s.scope}>{s.scope}</option>)}
            </select>
            <Input className="w-24" type="number" aria-label="Priority" placeholder="Priority" value={priority} onChange={(e) => setPriority(e.target.value)} />
          </div>
          <div className="grid md:grid-cols-2 gap-3">
            <div className="space-y-2 rounded border p-3">
              <div className="text-sm font-medium">When</div>
              <select className="h-9 w-full rounded-md border border-input bg-background px-2 text-sm" aria-label="Condition grouping" value={group} onChange={(e) => setGroup(e.target.value as 'all' | 'any' | 'not')}>
                <option value="all">ALL of these conditions</option><option value="any">ANY of these conditions</option><option value="not">NOT this condition</option>
              </select>
              <select className="h-9 w-full rounded-md border border-input bg-background px-2 text-sm" aria-label="Condition fact" value={fact} onChange={(e) => setFact(e.target.value)}>
                {(selectedScope?.facts ?? []).map((f) => <option key={f.name} value={f.name}>{f.name} — {f.description}</option>)}
              </select>
              <select className="h-9 w-full rounded-md border border-input bg-background px-2 text-sm" aria-label="Comparator" value={op} onChange={(e) => setOp(e.target.value)}>
                {(vocabulary.data?.comparators ?? []).map((c) => <option key={c}>{c}</option>)}
              </select>
              {selectedFact?.type === 'enum' ? (
                <select aria-label="Condition value" className="h-9 w-full rounded-md border border-input bg-background px-2 text-sm" value={value} onChange={(e) => setValue(e.target.value)}>{(selectedFact.values ?? []).map((v) => <option key={v}>{v}</option>)}</select>
              ) : <Input type="number" aria-label="Condition value" value={value} onChange={(e) => setValue(e.target.value)} placeholder="Value" />}
            </div>
            <div className="space-y-2 rounded border p-3">
              <div className="text-sm font-medium">Then</div>
              <select className="h-9 w-full rounded-md border border-input bg-background px-2 text-sm" aria-label="Action" value={actionName} onChange={(e) => setActionName(e.target.value)}>
                {(vocabulary.data?.actions ?? []).map((a) => <option key={a.name} value={a.name}>{a.name} — {a.description}</option>)}
              </select>
              {selectedAction?.type === 'enum' ? (
                <select aria-label="Action value" className="h-9 w-full rounded-md border border-input bg-background px-2 text-sm" value={actionValue} onChange={(e) => setActionValue(e.target.value)}>{(selectedAction.values ?? []).map((v) => <option key={v}>{v}</option>)}</select>
              ) : selectedAction?.type === 'boolean' ? (
                <select aria-label="Action value" className="h-9 w-full rounded-md border border-input bg-background px-2 text-sm" value={actionValue} onChange={(e) => setActionValue(e.target.value)}><option value="true">true</option><option value="false">false</option></select>
              ) : <Input type="number" aria-label="Action value" value={actionValue} onChange={(e) => setActionValue(e.target.value)} placeholder="Value" />}
            </div>
          </div>
          <Button onClick={() => create.mutate()} disabled={!name || create.isPending}>Create policy</Button>
          <p className="text-xs text-muted-foreground">Rules are evaluated server-side from the fixed vocabulary. Lower numeric priority wins when rules overlap.</p>
        </CardContent>
      </Card>

      <Card>
        <CardHeader><CardTitle>Conflict check</CardTitle></CardHeader>
        <CardContent className="space-y-2">
          <p className="text-sm text-muted-foreground">{conflicts.data?.precedence}</p>
          {conflicts.data?.conflicts.map((c) => <div key={c.ruleIds.join('-')} className="rounded border border-amber-300 bg-amber-50 p-2 text-sm dark:border-amber-500/30 dark:bg-amber-500/10 dark:text-amber-200">{c.explanation} <span className="font-mono">{c.ruleIds.join(', ')}</span></div>)}
          {conflicts.data?.conflicts.length === 0 && <p className="text-sm text-muted-foreground">No conflicting rules detected.</p>}
        </CardContent>
      </Card>

      <Card>
        <CardHeader><CardTitle>Rule simulation</CardTitle></CardHeader>
        <CardContent className="space-y-3">
          <div className="flex flex-wrap gap-2 items-center"><label htmlFor="wf-sim-amount" className="text-sm">{scope} amount</label><Input id="wf-sim-amount" className="w-40" type="number" value={simAmount} onChange={(e) => setSimAmount(e.target.value)} /><Button variant="outline" onClick={() => simulation.mutate()}>Simulate</Button></div>
          {simulation.data && <div className="rounded border p-3 text-sm"><div>Matched rules: {simulation.data.decision.matched.length || 'none'}</div><div className="font-mono text-xs mt-1">{JSON.stringify(simulation.data.decision.action)}</div></div>}
        </CardContent>
      </Card>

      <Card>
        <CardHeader><CardTitle>Policies</CardTitle></CardHeader>
        <CardContent>
          <Table>
            <TableHeader>
              <TableRow><TableHead>Name</TableHead><TableHead>Scope</TableHead><TableHead>Priority</TableHead><TableHead>Enabled</TableHead><TableHead /></TableRow>
            </TableHeader>
            <TableBody>
              {(policies.data ?? []).map((p) => (
                <TableRow key={p.id}>
                  <TableCell>{p.name}</TableCell>
                  <TableCell><Badge variant="outline">{p.scope}</Badge></TableCell>
                  <TableCell>{p.priority}</TableCell>
                  <TableCell><Badge>{p.enabled ? 'on' : 'off'}</Badge></TableCell>
                  <TableCell className="text-right space-x-2">
                    <Button size="sm" variant="outline" onClick={() => toggle.mutate({ id: p.id, enabled: !p.enabled })}>
                      {p.enabled ? 'Disable' : 'Enable'}
                    </Button>
                    <Button size="sm" variant="outline" onClick={() => remove.mutate(p.id)}>Delete</Button>
                  </TableCell>
                </TableRow>
              ))}
              {policies.data?.length === 0 && (
                <TableRow><TableCell colSpan={5} className="text-sm text-muted-foreground">No policies yet.</TableCell></TableRow>
              )}
            </TableBody>
          </Table>
        </CardContent>
      </Card>
    </div>
  );
}

function FeaturesTab() {
  const qc = useQueryClient();
  const features = useQuery({ queryKey: ['wf', 'features'], queryFn: wf.listFeatures });
  const set = useMutation({
    mutationFn: ({ f, on }: { f: string; on: boolean }) => wf.setFeature(f, on),
    onSuccess: (_d, v) => {
      toast.success(`${v.f} ${v.on ? 'enabled' : 'disabled'}`);
      void qc.invalidateQueries({ queryKey: ['wf', 'features'] });
    },
    onError: () => toast.error('Could not update feature'),
  });
  return (
    <Card>
      <CardHeader><CardTitle>Feature flags (per tenant)</CardTitle></CardHeader>
      <CardContent className="space-y-2">
        {features.data?.map((f) => (
          <div key={f.feature} className="flex items-center justify-between border rounded p-2">
            <span className="text-sm font-medium">
              {f.feature}{' '}
              <span className="text-muted-foreground font-normal">{f.enabled ? 'on' : 'off'}</span>
            </span>
            {f.tenantWritable ? (
              <div className="space-x-2">
                <Button size="sm" disabled={f.enabled} onClick={() => set.mutate({ f: f.feature, on: true })}>Enable</Button>
                <Button size="sm" variant="outline" disabled={!f.enabled} onClick={() => set.mutate({ f: f.feature, on: false })}>Disable</Button>
              </div>
            ) : (
              <span className="text-xs text-muted-foreground">Managed by the platform team</span>
            )}
          </div>
        ))}
      </CardContent>
    </Card>
  );
}

export function WorkflowEnginePage() {
  return (
    <AppLayout active="Automation">
    <div className="space-y-6 max-w-6xl mx-auto">
      <PageHeader title="Workflow & Automation Engine" description="Dunning analytics, predictions, AI proposals, and workflow control." />
      <Tabs defaultValue="overview">
        <TabsList className="max-w-full">
          <TabsTrigger value="overview"><Activity className="w-4 h-4 mr-1" />Overview</TabsTrigger>
          <TabsTrigger value="predictive"><Brain className="w-4 h-4 mr-1" />Predictive</TabsTrigger>
          <TabsTrigger value="assistant"><Bot className="w-4 h-4 mr-1" />Assistant</TabsTrigger>
          <TabsTrigger value="workflow"><GitBranch className="w-4 h-4 mr-1" />Workflow</TabsTrigger>
          <TabsTrigger value="policies"><ScrollText className="w-4 h-4 mr-1" />Policies</TabsTrigger>
          <TabsTrigger value="features"><ToggleLeft className="w-4 h-4 mr-1" />Features</TabsTrigger>
        </TabsList>
        <TabsContent value="overview"><OverviewTab /></TabsContent>
        <TabsContent value="predictive"><PredictiveTab /></TabsContent>
        <TabsContent value="assistant"><AssistantTab /></TabsContent>
        <TabsContent value="workflow"><WorkflowTab /></TabsContent>
        <TabsContent value="policies"><PoliciesTab /></TabsContent>
        <TabsContent value="features"><FeaturesTab /></TabsContent>
      </Tabs>
    </div>
    </AppLayout>
  );
}
