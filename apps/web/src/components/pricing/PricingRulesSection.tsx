import { useMemo, useState } from 'react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import type { Customer } from '@/hooks/use-customers';
import { type PricingRule, type PricingRuleScope, useCreatePricingRule, useDeletePricingRule, useUpdatePricingRule } from '@/hooks/use-pricing';
import type { Product } from '@/hooks/use-products';
import type { Shop } from '@/hooks/use-shops';
import { cn } from '@/lib/cn';
import { emptyRuleDraft, ruleDraftFrom, ruleEffect, ruleInput, ruleParty, ruleProblem, ruleSlab, ruleTarget, validity, type RuleDraft, type RuleEffectKind } from '@/lib/pricing-format';
import type { GroupOption } from './PriceListsSection';
import { caption, fail, section, selectClass, td, th } from './pricing-ui';

/**
 * Pricing rules (B2.1): discounts, fixed rates and free quantity on top of the list price. Higher
 * priority runs first; at equal priority the more specific rule does. Rules add up only when each
 * is marked "adds to others".
 */
export function PricingRulesSection({
  rules,
  canEdit,
  shops,
  customers,
  products,
  groups = [],
}: {
  rules: PricingRule[];
  canEdit: boolean;
  shops: Shop[];
  customers: Customer[];
  products: Product[];
  groups?: GroupOption[];
}) {
  const [editing, setEditing] = useState<PricingRule | null>(null);
  const update = useUpdatePricingRule();
  const remove = useDeletePricingRule();
  const onRemove = (r: PricingRule) => {
    if (!window.confirm(`Delete the rule “${r.name}”? Documents already made keep their prices.`)) return;
    remove.mutate({ id: r.id }, { onSuccess: () => toast.success('Rule deleted'), onError: fail('Could not delete the rule') });
  };
  return (
    <div className="space-y-6">
      <section className={section} aria-labelledby="pricing-rules-heading">
        <h2 id="pricing-rules-heading" className="font-semibold">
          Pricing rules
        </h2>
        <p className="text-sm text-muted-foreground">
          Rules apply on top of the list price. The rule with the highest priority applies first; at equal priority a product rule beats a category rule, which beats a
          brand rule, which beats a rule for all products, and a customer’s rule beats their group’s. A second rule applies only when both are marked “adds to
          others”.
        </p>
        {rules.length ? (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[60rem] text-sm" data-testid="pricing-rules">
              <thead className="border-b border-border text-left text-xs text-muted-foreground">
                <tr>
                  <th className={th}>Priority</th>
                  <th className={th}>Rule</th>
                  <th className={th}>Applies to</th>
                  <th className={th}>When</th>
                  <th className={th}>Gives</th>
                  <th className={th}>Valid</th>
                  <th className="py-2" />
                </tr>
              </thead>
              <tbody>
                {rules.map((r) => (
                  <tr key={r.id} className={cn('border-b border-border/60 last:border-0', !r.isActive && 'text-muted-foreground')} data-testid={`pricing-rule-${r.id}`}>
                    <td className={cn(td, 'tabular-nums')}>{r.priority}</td>
                    <td className={td}>
                      <div className="font-medium">{r.name}</div>
                      <div className="text-xs text-muted-foreground">
                        {[r.stackable ? 'Adds to others' : null, r.stopFurther ? 'Stops further rules' : null, r.kind === 'BUYING' ? 'Buying' : null].filter(Boolean).join(' · ')}
                      </div>
                    </td>
                    <td className={td}>
                      {ruleTarget(r)}
                      <div className="text-xs text-muted-foreground">{ruleParty(r)}</div>
                    </td>
                    <td className={td}>{ruleSlab(r)}</td>
                    <td className={cn(td, 'font-medium')}>{ruleEffect(r)}</td>
                    <td className={td}>{validity(r.validFrom, r.validUpto)}</td>
                    <td className="py-1.5 text-right align-top whitespace-nowrap">
                      {canEdit ? (
                        <>
                          <label className="mr-2 inline-flex items-center gap-1 text-xs">
                            <input
                              type="checkbox"
                              className="h-4 w-4 accent-primary"
                              aria-label={`${r.name} is on`}
                              checked={r.isActive}
                              disabled={update.isPending}
                              onChange={(e) => update.mutate({ id: r.id, isActive: e.target.checked }, { onError: fail('Could not change the rule') })}
                            />
                            On
                          </label>
                          <Button size="sm" variant="ghost" onClick={() => setEditing(r)}>
                            Edit
                          </Button>
                          <Button size="sm" variant="ghost" disabled={remove.isPending} onClick={() => onRemove(r)}>
                            Delete
                          </Button>
                        </>
                      ) : r.isActive ? null : (
                        <span className="text-xs">Off</span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <p className="text-sm text-muted-foreground">No pricing rules yet.</p>
        )}
      </section>
      {canEdit ? <RuleForm key={editing?.id ?? 'new'} rule={editing} shops={shops} customers={customers} products={products} groups={groups} onDone={() => setEditing(null)} /> : null}
    </div>
  );
}

const SCOPES: { value: PricingRuleScope; label: string }[] = [
  { value: 'ALL', label: 'All products' },
  { value: 'PRODUCT', label: 'One product' },
  { value: 'CATEGORY', label: 'A category' },
  { value: 'BRAND', label: 'A brand' },
];
const EFFECTS: { value: RuleEffectKind; label: string; caption: string }[] = [
  { value: 'DISCOUNT', label: 'A discount', caption: 'Discount %' },
  { value: 'RATE', label: 'A fixed rate', caption: 'Rate each' },
  { value: 'FREE', label: 'Free quantity', caption: 'Free units' },
];

function RuleForm({
  rule,
  shops,
  customers,
  products,
  groups,
  onDone,
}: {
  rule: PricingRule | null;
  shops: Shop[];
  customers: Customer[];
  products: Product[];
  groups: GroupOption[];
  onDone: () => void;
}) {
  const create = useCreatePricingRule();
  const update = useUpdatePricingRule();
  const [draft, setDraft] = useState<RuleDraft>(() => (rule ? ruleDraftFrom(rule) : emptyRuleDraft()));
  const set = <K extends keyof RuleDraft>(key: K, value: RuleDraft[K]) => setDraft((d) => ({ ...d, [key]: value }));
  const categories = useMemo(() => [...new Set(products.map((p) => p.category).filter(Boolean))].sort(), [products]);
  const brands = useMemo(() => [...new Set(products.map((p) => p.brand ?? '').filter(Boolean))].sort(), [products]);
  const problem = ruleProblem(draft);
  const effect = EFFECTS.find((e) => e.value === draft.effect)!;
  const onSave = () => {
    const done = {
      onSuccess: () => {
        toast.success(rule ? 'Rule saved' : 'Rule added');
        setDraft(emptyRuleDraft());
        onDone();
      },
      onError: fail('Could not save the rule'),
    };
    if (rule) update.mutate({ id: rule.id, ...ruleInput(draft) }, done);
    else create.mutate(ruleInput(draft), done);
  };
  return (
    <section className={section} aria-labelledby="pricing-rule-form-heading" data-testid="pricing-rule-form">
      <h2 id="pricing-rule-form-heading" className="font-semibold">
        {rule ? `Edit “${rule.name}”` : 'Add a rule'}
      </h2>
      <div className="grid gap-3 md:grid-cols-4">
        <label className="space-y-1 text-sm md:col-span-2">
          <span className={caption}>Name</span>
          <Input aria-label="Rule name" maxLength={120} value={draft.name} onChange={(e) => set('name', e.target.value)} placeholder="Bulk 10% off" />
        </label>
        <label className="space-y-1 text-sm">
          <span className={caption}>Priority (higher applies first)</span>
          <Input aria-label="Rule priority" type="number" min={-1000} max={1000} step={1} value={draft.priority} onChange={(e) => set('priority', e.target.value)} />
        </label>
        <label className="space-y-1 text-sm">
          <span className={caption}>Applies to</span>
          <select aria-label="Rule applies to" className={selectClass} value={draft.scope} onChange={(e) => set('scope', e.target.value as PricingRuleScope)}>
            {SCOPES.map((s) => (
              <option key={s.value} value={s.value}>
                {s.label}
              </option>
            ))}
          </select>
        </label>
        {draft.scope === 'PRODUCT' ? (
          <label className="space-y-1 text-sm md:col-span-2">
            <span className={caption}>Product</span>
            <select aria-label="Rule product" className={selectClass} value={draft.productId} onChange={(e) => set('productId', e.target.value)}>
              <option value="">Choose a product…</option>
              {products.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.productCode} {p.description}
                </option>
              ))}
            </select>
          </label>
        ) : draft.scope === 'CATEGORY' ? (
          <label className="space-y-1 text-sm md:col-span-2">
            <span className={caption}>Category</span>
            <Input aria-label="Rule category" list="pricing-categories" maxLength={120} value={draft.category} onChange={(e) => set('category', e.target.value)} />
            <datalist id="pricing-categories">
              {categories.map((c) => (
                <option key={c} value={c} />
              ))}
            </datalist>
          </label>
        ) : draft.scope === 'BRAND' ? (
          <label className="space-y-1 text-sm md:col-span-2">
            <span className={caption}>Brand</span>
            <Input aria-label="Rule brand" list="pricing-brands" maxLength={120} value={draft.brand} onChange={(e) => set('brand', e.target.value)} />
            <datalist id="pricing-brands">
              {brands.map((b) => (
                <option key={b} value={b} />
              ))}
            </datalist>
          </label>
        ) : null}
        <label className="space-y-1 text-sm">
          <span className={caption}>Customer (optional)</span>
          <select aria-label="Rule customer" className={selectClass} value={draft.customerId} onChange={(e) => set('customerId', e.target.value)}>
            <option value="">Every customer</option>
            {customers.map((c) => (
              <option key={c.id} value={c.id}>
                {c.customerName}
              </option>
            ))}
          </select>
        </label>
        {groups.length || draft.customerGroupId ? (
          <label className="space-y-1 text-sm">
            <span className={caption}>Customer group (optional)</span>
            <select aria-label="Rule customer group" className={selectClass} value={draft.customerGroupId} onChange={(e) => set('customerGroupId', e.target.value)}>
              <option value="">Every group</option>
              {groups.map((g) => (
                <option key={g.id} value={g.id}>
                  {g.name}
                </option>
              ))}
            </select>
          </label>
        ) : null}
        <label className="space-y-1 text-sm">
          <span className={caption}>Shop (optional)</span>
          <select aria-label="Rule shop" className={selectClass} value={draft.shopId} onChange={(e) => set('shopId', e.target.value)}>
            <option value="">Every shop</option>
            {shops.map((s) => (
              <option key={s.id} value={s.id}>
                {s.shopName}
              </option>
            ))}
          </select>
        </label>
        <label className="space-y-1 text-sm">
          <span className={caption}>Quantity from (optional)</span>
          <Input aria-label="Rule quantity from" type="number" min={0} step="any" value={draft.minQty} onChange={(e) => set('minQty', e.target.value)} />
        </label>
        <label className="space-y-1 text-sm">
          <span className={caption}>Quantity up to (optional)</span>
          <Input aria-label="Rule quantity up to" type="number" min={0} step="any" value={draft.maxQty} onChange={(e) => set('maxQty', e.target.value)} />
        </label>
        <label className="space-y-1 text-sm">
          <span className={caption}>Line amount from (optional)</span>
          <Input aria-label="Rule amount from" type="number" min={0} step="0.01" value={draft.minAmount} onChange={(e) => set('minAmount', e.target.value)} />
        </label>
        <label className="space-y-1 text-sm">
          <span className={caption}>Line amount up to (optional)</span>
          <Input aria-label="Rule amount up to" type="number" min={0} step="0.01" value={draft.maxAmount} onChange={(e) => set('maxAmount', e.target.value)} />
        </label>
        <label className="space-y-1 text-sm">
          <span className={caption}>Gives</span>
          <select aria-label="Rule gives" className={selectClass} value={draft.effect} onChange={(e) => set('effect', e.target.value as RuleEffectKind)}>
            {EFFECTS.map((e) => (
              <option key={e.value} value={e.value}>
                {e.label}
              </option>
            ))}
          </select>
        </label>
        <label className="space-y-1 text-sm">
          <span className={caption}>{effect.caption}</span>
          <Input aria-label="Rule value" type="number" min={0} step="any" value={draft.value} onChange={(e) => set('value', e.target.value)} />
        </label>
        <label className="space-y-1 text-sm">
          <span className={caption}>Valid from (optional)</span>
          <Input aria-label="Rule valid from" type="date" value={draft.validFrom} onChange={(e) => set('validFrom', e.target.value)} />
        </label>
        <label className="space-y-1 text-sm">
          <span className={caption}>Valid until (optional)</span>
          <Input aria-label="Rule valid until" type="date" value={draft.validUpto} onChange={(e) => set('validUpto', e.target.value)} />
        </label>
      </div>
      <div className="flex flex-wrap gap-4 text-sm">
        <label className="flex items-center gap-2">
          <input type="checkbox" className="h-4 w-4 accent-primary" checked={draft.stackable} onChange={(e) => set('stackable', e.target.checked)} />
          Adds to other rules
        </label>
        <label className="flex items-center gap-2">
          <input type="checkbox" className="h-4 w-4 accent-primary" checked={draft.stopFurther} onChange={(e) => set('stopFurther', e.target.checked)} />
          Stops further rules
        </label>
        <label className="flex items-center gap-2">
          <input type="checkbox" className="h-4 w-4 accent-primary" checked={draft.isActive} onChange={(e) => set('isActive', e.target.checked)} />
          On
        </label>
      </div>
      {draft.effect === 'FREE' ? <p className="text-xs text-muted-foreground">Free units are added at no charge, and no discount applies to the same line.</p> : null}
      <div className="flex flex-wrap items-center gap-3">
        <Button onClick={onSave} disabled={problem !== null || create.isPending || update.isPending}>
          {rule ? 'Save rule' : 'Add rule'}
        </Button>
        {rule ? (
          <Button variant="ghost" onClick={onDone}>
            Cancel
          </Button>
        ) : null}
        {problem && draft.name ? <span className="text-sm text-muted-foreground">{problem}</span> : null}
      </div>
    </section>
  );
}
