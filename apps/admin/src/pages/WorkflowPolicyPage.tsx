import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useMemo, useState } from 'react';
import { useParams } from 'react-router-dom';
import { apiErrorInfo, errorMessage } from '@/lib/api';
import { policyAdminApi, workflowAdminApi } from '@/lib/workflow-admin-api';

const roles = ['PURCHASE_MANAGER', 'ADMIN', 'OWNER'];
function graphFor(steps: string[]) {
  const nodes: unknown[] = [{ key: 'entry', kind: 'ENTRY', label: 'Start' }];
  const edges: unknown[] = [];
  let from = 'entry';
  steps.forEach((role, i) => {
    const action = `approval-${i + 1}`; const gate = `gate-${i + 1}`;
    nodes.push({ key: action, kind: 'ACTION', label: `Approval ${i + 1}`, action: { type: 'approval', params: { approverRole: role } } });
    nodes.push({ key: gate, kind: 'CONDITION', label: 'Approved?', condition: { type: 'approvalReceived' } });
    edges.push({ from, to: action }, { from: action, to: gate }, { from: gate, to: i === steps.length - 1 ? 'approved' : `approval-${i + 2}`, when: true }, { from: gate, to: 'rejected', when: false });
    from = gate;
  });
  nodes.push({ key: 'approved', kind: 'TERMINAL', terminalReason: 'approved' }, { key: 'rejected', kind: 'TERMINAL', terminalReason: 'rejected' });
  return { key: 'purchase-order-approval-chain', name: 'Purchase order approval chain', nodes, edges };
}

export function ApprovalChainPage() {
  const { companyId = '' } = useParams(); const qc = useQueryClient(); const [count, setCount] = useState(2); const [saved, setSaved] = useState('');
  const catalog = useQuery({ queryKey: ['workflow-catalog', companyId], queryFn: () => workflowAdminApi.catalog(companyId) });
  const mutation = useMutation({ mutationFn: () => workflowAdminApi.create(companyId, graphFor(Array.from({ length: count }, (_, i) => roles[i % roles.length]))), onSuccess: (row) => { setSaved(`Saved workflow ${row.key}`); qc.invalidateQueries({ queryKey: ['workflows', companyId] }); } });
  const unsupported = catalog.data && !catalog.data.actions.some((x) => x.type === 'approval');
  return <div className="space-y-4"><h2 className="text-xl font-semibold">Approval chain</h2><p className="text-sm text-slate-600">Build a compiler-validated approval graph for purchase orders.</p>{unsupported && <p className="rounded bg-amber-50 p-3 text-sm text-amber-800">The API has not registered the approval action for this tenant.</p>}<label className="block text-sm">Approval levels<select className="mt-1 block rounded border p-2" value={count} onChange={(e) => setCount(Number(e.target.value))}>{[2, 3, 4].map((n) => <option key={n}>{n}</option>)}</select></label><div className="rounded border bg-slate-50 p-3 text-sm">{Array.from({ length: count }, (_, i) => <div key={i}>Level {i + 1}: {roles[i % roles.length]}</div>)}</div><button disabled={Boolean(unsupported) || mutation.isPending} onClick={() => mutation.mutate()} className="rounded bg-slate-900 px-4 py-2 text-white disabled:opacity-50">{mutation.isPending ? 'Saving…' : 'Save approval chain'}</button>{saved && <p className="text-sm text-green-700">{saved}</p>}{mutation.isError && <p role="alert" className="text-sm text-red-700">{errorMessage(mutation.error)} {apiErrorInfo(mutation.error).details ? 'Review the compiler details.' : ''}</p>}</div>;
}

/** The policies in the order being edited; any the order doesn't name yet keep their server position at the end. */
export function orderedPolicies<T extends { id: string }>(list: T[], order: string[]): T[] {
  const byId = new Map(list.map((p) => [p.id, p]));
  const placed = order.map((id) => byId.get(id)).filter((p): p is T => Boolean(p));
  const placedIds = new Set(placed.map((p) => p.id));
  return [...placed, ...list.filter((p) => !placedIds.has(p.id))];
}

export function PolicyRulesPage() {
  const { companyId = '' } = useParams(); const qc = useQueryClient(); const [name, setName] = useState('High-value purchase approval'); const [scope, setScope] = useState(''); const [fact, setFact] = useState(''); const [op, setOp] = useState('gte'); const [value, setValue] = useState('50000'); const [action, setAction] = useState('requiresApproval'); const [rows, setRows] = useState<string[]>([]);
  const vocab = useQuery({ queryKey: ['policy-vocabulary'], queryFn: policyAdminApi.vocabulary }); const policies = useQuery({ queryKey: ['policies', companyId], queryFn: () => policyAdminApi.list(companyId) });
  const selected = vocab.data?.scopes.find((s) => s.scope === scope) ?? vocab.data?.scopes[0]; const facts = selected?.facts ?? []; const chosenFact = facts.find((f) => f.name === fact) ?? facts[0];
  const safeOp = chosenFact?.type === 'number' || ['eq', 'ne', 'in'].includes(op) ? op : 'eq';
  const create = useMutation({ mutationFn: () => policyAdminApi.create(companyId, { name, scope: selected?.scope, condition: { fact: chosenFact?.name, op: safeOp, value: chosenFact?.type === 'number' ? Number(value) : value }, action: { [action]: action === 'requiresApproval' ? true : action === 'approvalCount' ? Number(value) : action === 'approvalRole' ? 'PURCHASE_MANAGER' : 'HIGH' }, enabled: true, priority: 10 }), onSuccess: () => qc.invalidateQueries({ queryKey: ['policies', companyId] }) });
  const list = useMemo(() => policies.data ?? [], [policies.data]);
  // The order being edited starts as the server's order, and starts again from it after each refetch.
  useEffect(() => { setRows(list.map((p) => p.id)); }, [list]);
  const ordered = orderedPolicies(list, rows);
  return <div className="space-y-4"><h2 className="text-xl font-semibold">Policy rules</h2><p className="text-sm text-slate-600">All fields come from the server policy vocabulary.</p>{vocab.isLoading && <p>Loading vocabulary…</p>}<div className="grid gap-3 md:grid-cols-2"><label className="text-sm">Rule name<input className="mt-1 block w-full rounded border p-2" value={name} onChange={(e) => setName(e.target.value)} /></label><label className="text-sm">Scope<select className="mt-1 block w-full rounded border p-2" value={selected?.scope ?? ''} onChange={(e) => { setScope(e.target.value); setFact(''); }}>{(vocab.data?.scopes ?? []).map((s) => <option key={s.scope} value={s.scope}>{s.scope}</option>)}</select></label><label className="text-sm">Fact<select className="mt-1 block w-full rounded border p-2" value={chosenFact?.name ?? ''} onChange={(e) => setFact(e.target.value)}>{facts.map((f) => <option key={f.name} value={f.name}>{f.name}</option>)}</select></label><label className="text-sm">Comparator<select className="mt-1 block w-full rounded border p-2" value={safeOp} onChange={(e) => setOp(e.target.value)}>{(vocab.data?.comparators ?? []).filter((x) => chosenFact?.type === 'number' || ['eq', 'ne', 'in'].includes(x)).map((x) => <option key={x}>{x}</option>)}</select></label><label className="text-sm">Value{chosenFact?.type === 'enum' ? <select className="mt-1 block w-full rounded border p-2" value={value} onChange={(e) => setValue(e.target.value)}>{(chosenFact.values ?? []).map((v) => <option key={v}>{v}</option>)}</select> : <input className="mt-1 block w-full rounded border p-2" type="number" value={value} onChange={(e) => setValue(e.target.value)} />}</label><label className="text-sm">Action<select className="mt-1 block w-full rounded border p-2" value={action} onChange={(e) => setAction(e.target.value)}>{(vocab.data?.actions ?? []).map((x) => <option key={x.name}>{x.name}</option>)}</select></label></div><button onClick={() => create.mutate()} disabled={!selected || !chosenFact || create.isPending} className="rounded bg-slate-900 px-4 py-2 text-white disabled:opacity-50">Save rule</button>{create.isError && <p role="alert" className="text-sm text-red-700">{errorMessage(create.error)}</p>}<div className="space-y-2">{ordered.map((p) => <div key={p.id} draggable onDragStart={(e) => e.dataTransfer.setData('text/plain', p.id)} onDragOver={(e) => e.preventDefault()} onDrop={(e) => { const from = rows.indexOf(e.dataTransfer.getData('text/plain')); const to = rows.indexOf(p.id); if (from >= 0 && to >= 0) setRows((r) => { const next = [...r]; const [x] = next.splice(from, 1); next.splice(to, 0, x); return next; }); }} className="rounded border p-3"><b>{p.name}</b><span className="ml-3 text-sm text-slate-500">{p.scope} · priority {p.priority}</span></div>)}</div>{list.length > 1 && <button onClick={() => policyAdminApi.reorder(companyId, rows).then(() => qc.invalidateQueries({ queryKey: ['policies', companyId] }))} className="rounded border px-4 py-2">Save order</button>}</div>;
}

