import { useState } from 'react';
import { buttonClass } from '@/components/ui/button';
import type { CrmRule, CrmShop, CrmSource } from '@/lib/crm-setup-api';
import { editedRule, isCatchAll, MOST, moved, peopleOf, removedAt, replacedAt, ruleConditions, ruleId, rulePeople, ruleReceivers } from '@/lib/crm-setup-editing';
import { InWords, MoveButtons, RemoveButton, WordList, type EditorProps } from './parts';

export function RulesEditor({ setup, shops, change }: EditorProps) {
  const rules = setup.assignment;
  const [open, setOpen] = useState<number | null>(null);
  const catchAll = rules.findIndex(isCatchAll);
  const nobody = peopleOf(shops).length === 0;

  const add = () => {
    const rule: CrmRule = { shopIds: [], cities: [], productGroups: [], userIds: [] };
    change('assignment', [...rules, rule]);
    setOpen(ruleId(rule));
  };

  return (
    <>
      {nobody && <p className="mb-3 rounded-md bg-amber-50 px-3 py-2 text-sm text-amber-800">Nobody in this customer can work leads yet. Give people a role with the right to leads first.</p>}
      <div aria-hidden="true" className="hidden gap-3 border-b border-slate-200 pb-2 text-xs font-semibold uppercase tracking-wide text-slate-500 sm:flex">
        <span className="w-5" />
        <span className="flex-1">When</span>
        <span className="flex-1">Give to</span>
        <span className="w-56" />
      </div>
      <ol className="divide-y divide-slate-200">
        {rules.map((rule, i) => {
          const id = ruleId(rule);
          const name = `rule ${i + 1}`;
          return (
            <li key={id} className="py-2.5">
              <div className="flex flex-wrap items-center gap-x-3 gap-y-2 text-sm">
                <span className="w-5 text-slate-500">{i + 1}</span>
                <span className="min-w-32 flex-1 break-words">{ruleConditions(rule, shops, setup.sources)}</span>
                <span className="min-w-32 flex-1 break-words">{ruleReceivers(rule, shops)}</span>
                <span className="flex flex-wrap gap-1 sm:w-56 sm:justify-end">
                  <button type="button" aria-expanded={open === id} aria-label={`${open === id ? 'Close' : 'Change'} ${name}`} onClick={() => setOpen(open === id ? null : id)} className={buttonClass('secondary', 'sm')}>
                    {open === id ? 'Close' : 'Change'}
                  </button>
                  <MoveButtons name={name} first={i === 0} last={i === rules.length - 1} onMove={(by) => change('assignment', moved(rules, i, by))} />
                  <RemoveButton name={name} onClick={() => change('assignment', removedAt(rules, i))} />
                </span>
              </div>
              {i === catchAll && i < rules.length - 1 && <p className="mt-1 pl-8 text-xs text-amber-800">This rule fits every lead, so the rules below it are never used.</p>}
              {open === id && <RuleForm rule={rule} shops={shops} sources={setup.sources} onChange={(patch) => change('assignment', replacedAt(rules, i, editedRule(rule, patch)))} />}
            </li>
          );
        })}
        <li className="flex flex-wrap gap-x-3 py-2.5 text-sm">
          <span className="w-5" />
          <span className="min-w-32 flex-1">Nothing fits</span>
          <span className="min-w-32 flex-1">Managers&apos; list</span>
          <span className="hidden w-56 sm:block" />
        </li>
      </ol>
      <button type="button" disabled={rules.length >= MOST.assignment} onClick={add} className={buttonClass('secondary', 'md', 'mt-3')}>
        Add a rule
      </button>
      <InWords>A rule can use the shop, the source, the city and the product group. A manager can always move a lead by hand.</InWords>
    </>
  );
}

const toggled = (ids: string[], id: string) => (ids.includes(id) ? ids.filter((one) => one !== id) : [...ids, id]);

function RuleForm({ rule, shops, sources, onChange }: { rule: CrmRule; shops: CrmShop[]; sources: CrmSource[]; onChange: (patch: Partial<CrmRule>) => void }) {
  const closedShops = rule.shopIds.filter((id) => !shops.some((shop) => shop.id === id));
  const people = peopleOf(shops, rule.shopIds);
  const others = rulePeople(rule, shops).filter((one) => !one.fits);
  return (
    <div className="mt-3 space-y-4 rounded-lg border border-slate-200 bg-slate-50 p-3 sm:ml-8">
      <p className="text-sm text-slate-600">All that is filled in must fit. Leave everything empty for every lead.</p>
      <div className="grid gap-4 sm:grid-cols-2">
        <CheckList
          legend="Shops"
          options={[...shops, ...closedShops.map((id) => ({ id, name: 'A closed shop' }))]}
          chosen={rule.shopIds}
          empty="This customer has no open shop."
          onToggle={(id) => onChange({ shopIds: toggled(rule.shopIds, id) })}
        />
        <CheckList
          legend="Give to, in turn"
          options={people}
          chosen={rule.userIds}
          empty={rule.shopIds.length > 0 ? 'Nobody in these shops can work leads.' : 'Nobody can work leads yet.'}
          onToggle={(id) => onChange({ userIds: toggled(rule.userIds, id) })}
        />
      </div>
      <CheckList
        legend="Sources"
        options={sources.filter((one) => one.active || rule.sources?.includes(one.key)).map((one) => ({ id: one.key, name: one.name }))}
        chosen={rule.sources ?? []}
        empty="No source is on."
        onToggle={(key) => onChange({ sources: toggled(rule.sources ?? [], key) })}
      />
      {others.length > 0 && (
        <ul className="space-y-1 text-sm text-amber-800">
          {others.map((one) => (
            <li key={one.id} className="flex flex-wrap items-center gap-2">
              <span>{one.name ? `${one.name} does not work in these shops and gets no leads from this rule.` : 'Somebody who cannot work leads any more.'}</span>
              <RemoveButton name={one.name ?? 'the person who left'} onClick={() => onChange({ userIds: rule.userIds.filter((id) => id !== one.id) })} />
            </li>
          ))}
        </ul>
      )}
      <div className="grid gap-4 sm:grid-cols-2">
        <WordList label="Cities" words={rule.cities} most={MOST.cities} maxLength={80} onChange={(cities) => onChange({ cities })} />
        <WordList label="Product groups" words={rule.productGroups} most={MOST.productGroups} maxLength={100} onChange={(productGroups) => onChange({ productGroups })} />
      </div>
    </div>
  );
}

function CheckList({ legend, options, chosen, empty, onToggle }: { legend: string; options: { id: string; name: string }[]; chosen: string[]; empty: string; onToggle: (id: string) => void }) {
  return (
    <fieldset className="min-w-0">
      <legend className="text-sm font-medium text-slate-900">{legend}</legend>
      {options.length === 0 ? (
        <p className="mt-1 text-sm text-slate-500">{empty}</p>
      ) : (
        <div className="mt-1 max-h-48 space-y-1 overflow-y-auto rounded-md border border-slate-300 bg-white p-2">
          {options.map((option) => (
            <label key={option.id} className="flex items-start gap-2 text-sm">
              <input type="checkbox" checked={chosen.includes(option.id)} onChange={() => onToggle(option.id)} className="mt-0.5" />
              <span className="min-w-0 break-words">{option.name}</span>
            </label>
          ))}
        </div>
      )}
    </fieldset>
  );
}
