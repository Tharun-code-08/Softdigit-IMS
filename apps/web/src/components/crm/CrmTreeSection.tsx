import { useMemo, useState } from 'react';
import { toast } from 'sonner';
import { caption, fail, section, selectClass, td, th } from '@/components/pricing/pricing-ui';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { type CrmKind, type CrmNode, type CrmNodeInput, useCreateCrmNode, useCrmNodes, useDeleteCrmNode, useUpdateCrmNode } from '@/hooks/use-crm';
import { cn } from '@/lib/cn';
import { flattenTree, selfAndBelow } from '@/lib/crm-tree';

/** What each tree calls its parts. */
const WORDS: Record<CrmKind, { one: string; many: string; folder: string; example: string; defaultHint?: string }> = {
  'customer-groups': { one: 'customer group', many: 'Customer groups', folder: 'Holds other groups', example: 'Wholesale', defaultHint: 'New customers go here' },
  territories: { one: 'territory', many: 'Territories', folder: 'Holds other territories', example: 'North', defaultHint: 'New customers go here' },
  'sales-persons': { one: 'sales person', many: 'Sales persons', folder: 'A team (holds sales persons)', example: 'Asha' },
};

type Draft = { name: string; parentId: string; isGroup: boolean; isDefault: boolean; isActive: boolean; userId: string; commissionRate: string };
const empty = (): Draft => ({ name: '', parentId: '', isGroup: false, isDefault: false, isActive: true, userId: '', commissionRate: '0' });
const draftFrom = (n: CrmNode): Draft => ({
  name: n.name,
  parentId: n.parentId ?? '',
  isGroup: n.isGroup,
  isDefault: Boolean(n.isDefault),
  isActive: n.isActive,
  userId: n.userId ?? '',
  commissionRate: String(Number(n.commissionRate ?? 0)),
});

/** "3 customers, 1 price list" for a node, or ''. */
function usage(n: CrmNode): string {
  const c = n._count ?? {};
  const parts = [
    c.customers ? `${c.customers} customer${c.customers === 1 ? '' : 's'}` : '',
    c.priceLists ? `${c.priceLists} price list${c.priceLists === 1 ? '' : 's'}` : '',
    c.pricingRules ? `${c.pricingRules} rule${c.pricingRules === 1 ? '' : 's'}` : '',
    c.salesOrders ? `${c.salesOrders} order${c.salesOrders === 1 ? '' : 's'}` : '',
    c.invoices ? `${c.invoices} invoice${c.invoices === 1 ? '' : 's'}` : '',
  ].filter(Boolean);
  return parts.join(', ');
}

/**
 * B2.2b: one tree (customer groups, territories or sales persons) with its form. Folders hold other
 * nodes; customers and documents are put in nodes that are not folders.
 */
export function CrmTreeSection({ kind, canEdit, users = [] }: { kind: CrmKind; canEdit: boolean; users?: { id: string; name: string; email: string }[] }) {
  const words = WORDS[kind];
  const { data: nodes = [], isLoading } = useCrmNodes(kind);
  const remove = useDeleteCrmNode(kind);
  const [editing, setEditing] = useState<CrmNode | null>(null);
  const rows = useMemo(() => flattenTree(nodes), [nodes]);
  const onRemove = (n: CrmNode) => {
    if (!window.confirm(`Delete the ${words.one} “${n.name}”?`)) return;
    void remove.mutateAsync({ id: n.id }).then(() => toast.success(`${capital(words.one)} deleted`), fail(`Could not delete the ${words.one}`));
  };
  return (
    <div className="space-y-6">
      <section className={section} aria-labelledby={`${kind}-heading`}>
        <h2 id={`${kind}-heading`} className="font-semibold">
          {words.many}
        </h2>
        {isLoading ? (
          <p className="text-sm text-muted-foreground">Loading…</p>
        ) : rows.length ? (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[40rem] text-sm" data-testid={`${kind}-tree`}>
              <thead className="border-b border-border text-left text-xs text-muted-foreground">
                <tr>
                  <th className={th}>Name</th>
                  {kind === 'sales-persons' ? <th className={th}>User · commission</th> : null}
                  <th className={th}>Used by</th>
                  <th className="py-2" />
                </tr>
              </thead>
              <tbody>
                {rows.map(({ node, depth }) => (
                  <tr key={node.id} className={cn('border-b border-border/60 last:border-0', !node.isActive && 'text-muted-foreground')} data-testid={`${kind}-${node.id}`}>
                    <td className={td}>
                      <span style={{ paddingLeft: `${depth * 1.25}rem` }} className={cn('max-md:inline-block', node.isGroup && 'font-medium')}>
                        {node.isGroup ? '▸ ' : ''}
                        {node.name}
                      </span>
                      {node.isDefault ? <span className="ml-2 rounded bg-muted px-1.5 py-0.5 text-[11px]">Default</span> : null}
                      {!node.isActive ? <span className="ml-2 text-xs">(off)</span> : null}
                    </td>
                    {kind === 'sales-persons' ? (
                      <td className={td}>
                        {node.isGroup ? (node.user ? `Led by ${node.user.name}` : '') : `${node.user ? node.user.name : 'No user'} · ${Number(node.commissionRate ?? 0)}%`}
                      </td>
                    ) : null}
                    <td className={cn(td, 'text-muted-foreground')}>{usage(node) || '—'}</td>
                    <td className="py-1.5 text-right align-top whitespace-nowrap">
                      {canEdit ? (
                        <>
                          <Button size="sm" variant="ghost" onClick={() => setEditing(node)}>
                            Edit
                          </Button>
                          <Button size="sm" variant="ghost" disabled={remove.isPending} onClick={() => onRemove(node)}>
                            Delete
                          </Button>
                        </>
                      ) : null}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <p className="text-sm text-muted-foreground">None yet.</p>
        )}
      </section>
      {canEdit ? <NodeForm key={editing?.id ?? 'new'} kind={kind} node={editing} nodes={nodes} users={users} onDone={() => setEditing(null)} /> : null}
    </div>
  );
}

function NodeForm({ kind, node, nodes, users, onDone }: { kind: CrmKind; node: CrmNode | null; nodes: CrmNode[]; users: { id: string; name: string; email: string }[]; onDone: () => void }) {
  const words = WORDS[kind];
  const create = useCreateCrmNode(kind);
  const update = useUpdateCrmNode(kind);
  const [draft, setDraft] = useState<Draft>(() => (node ? draftFrom(node) : empty()));
  const set = <K extends keyof Draft>(key: K, value: Draft[K]) => setDraft((d) => ({ ...d, [key]: value }));
  const blocked = node ? selfAndBelow(node.id, nodes) : new Set<string>();
  const folders = nodes.filter((n) => n.isGroup && !blocked.has(n.id));
  const rate = Number(draft.commissionRate);
  const problem = !draft.name.trim()
    ? 'Give it a name.'
    : draft.isDefault && draft.isGroup
      ? 'The default takes customers, so it cannot hold others.'
      : kind === 'sales-persons' && !(rate >= 0 && rate <= 100)
        ? 'Commission is 0 to 100%.'
        : null;
  const onSave = () => {
    const input: CrmNodeInput = {
      name: draft.name.trim(),
      parentId: draft.parentId || null,
      isGroup: draft.isGroup,
      isActive: draft.isActive,
      ...(kind === 'sales-persons' ? { userId: draft.userId || null, commissionRate: rate } : { isDefault: draft.isDefault }),
    };
    const done = {
      onSuccess: () => {
        toast.success(node ? 'Saved' : `${capital(words.one)} added`);
        setDraft(empty());
        onDone();
      },
      onError: fail(`Could not save the ${words.one}`),
    };
    if (node) update.mutate({ id: node.id, ...input }, done);
    else create.mutate(input, done);
  };
  return (
    <section className={section} aria-labelledby={`${kind}-form-heading`} data-testid={`${kind}-form`}>
      <h2 id={`${kind}-form-heading`} className="font-semibold">
        {node ? `Edit “${node.name}”` : `Add a ${words.one}`}
      </h2>
      <div className="grid gap-3 md:grid-cols-3">
        <label className="space-y-1 text-sm">
          <span className={caption}>Name</span>
          <Input aria-label={`${capital(words.one)} name`} maxLength={120} value={draft.name} onChange={(e) => set('name', e.target.value)} placeholder={words.example} />
        </label>
        <label className="space-y-1 text-sm">
          <span className={caption}>Inside</span>
          <select aria-label={`${capital(words.one)} inside`} className={selectClass} value={draft.parentId} onChange={(e) => set('parentId', e.target.value)}>
            <option value="">The top</option>
            {folders.map((f) => (
              <option key={f.id} value={f.id}>
                {f.name}
              </option>
            ))}
          </select>
        </label>
        {kind === 'sales-persons' && !draft.isGroup ? (
          <>
            <label className="space-y-1 text-sm">
              <span className={caption}>User (optional)</span>
              <select aria-label="Sales person user" className={selectClass} value={draft.userId} onChange={(e) => set('userId', e.target.value)}>
                <option value="">No user</option>
                {users.map((u) => (
                  <option key={u.id} value={u.id}>
                    {u.name} ({u.email})
                  </option>
                ))}
              </select>
            </label>
            <label className="space-y-1 text-sm">
              <span className={caption}>Commission % (of the invoice before tax, as it is paid)</span>
              <Input aria-label="Sales person commission" type="number" min={0} max={100} step="0.01" value={draft.commissionRate} onChange={(e) => set('commissionRate', e.target.value)} />
            </label>
          </>
        ) : null}
        {kind === 'sales-persons' && draft.isGroup ? (
          <label className="space-y-1 text-sm">
            <span className={caption}>Team leader (optional). Sees and works the leads of everybody in this team, in the shops where they work</span>
            <select aria-label="Team leader" className={selectClass} value={draft.userId} onChange={(e) => set('userId', e.target.value)}>
              <option value="">No leader</option>
              {users.map((u) => (
                <option key={u.id} value={u.id}>
                  {u.name} ({u.email})
                </option>
              ))}
            </select>
          </label>
        ) : null}
      </div>
      <div className="flex flex-wrap gap-4 text-sm">
        <label className="flex items-center gap-2">
          <input type="checkbox" className="h-4 w-4 accent-primary" checked={draft.isGroup} onChange={(e) => set('isGroup', e.target.checked)} />
          {words.folder}
        </label>
        {words.defaultHint ? (
          <label className="flex items-center gap-2">
            <input type="checkbox" className="h-4 w-4 accent-primary" checked={draft.isDefault} onChange={(e) => set('isDefault', e.target.checked)} />
            Default ({words.defaultHint.toLowerCase()})
          </label>
        ) : null}
        <label className="flex items-center gap-2">
          <input type="checkbox" className="h-4 w-4 accent-primary" checked={draft.isActive} onChange={(e) => set('isActive', e.target.checked)} />
          In use
        </label>
      </div>
      <div className="flex flex-wrap items-center gap-3">
        <Button onClick={onSave} disabled={problem !== null || create.isPending || update.isPending}>
          {node ? 'Save' : `Add ${words.one}`}
        </Button>
        {node ? (
          <Button variant="ghost" onClick={onDone}>
            Cancel
          </Button>
        ) : null}
        {problem && draft.name ? <span className="text-sm text-muted-foreground">{problem}</span> : null}
      </div>
    </section>
  );
}

const capital = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
