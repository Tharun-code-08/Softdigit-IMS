import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Plus, Trash2 } from '@/components/ui/icons';
import { loadMenu, menuItemProblem, menuLineName, saveMenu, type MenuItem } from '@/lib/canteen-menu';

const money = (value: number) => `₹${value.toFixed(2)}`;

/**
 * The till's canteen menu: tap an item to add it to the cart. "Add item" puts a new one on the menu; "Edit menu"
 * changes prices or takes items off. Saved in this browser for the branch, so a change here leaves the other branches
 * as they are. `counts`: how many of each item are in the cart, by its line name, shown on its tile.
 */
export function CanteenMenu(props: CanteenMenuProps) {
  // A fresh menu for each branch: a price box still open from the last branch must not save its price into this one.
  return <BranchMenu key={`${props.companyId}:${props.shopId ?? ''}`} {...props} />;
}

type CanteenMenuProps = { companyId: string; shopId: string | null | undefined; search: string; onPick: (item: MenuItem) => void; counts?: ReadonlyMap<string, number> };

function BranchMenu({ companyId, shopId, search, onPick, counts }: CanteenMenuProps) {
  const [items, setItems] = useState<MenuItem[]>(() => loadMenu({ companyId, shopId }));
  const [editing, setEditing] = useState(false);
  const [adding, setAdding] = useState(false);
  const [draft, setDraft] = useState({ name: '', portion: '', price: '' });
  const [problem, setProblem] = useState<string | null>(null);

  const update = (next: MenuItem[]) => {
    setItems(next);
    saveMenu({ companyId, shopId }, next);
  };

  const addItem = () => {
    const issue = menuItemProblem(draft.name, draft.price);
    if (issue) return setProblem(issue);
    update([...items, { id: `item-${Date.now()}`, name: draft.name.trim(), portion: draft.portion.trim(), price: Math.round(Number(draft.price) * 100) / 100 }]);
    setDraft({ name: '', portion: '', price: '' });
    setProblem(null);
    setAdding(false);
  };

  const term = search.trim().toLowerCase();
  const shown = term ? items.filter((item) => `${item.name} ${item.portion}`.toLowerCase().includes(term)) : items;

  return (
    <div className="space-y-4" data-testid="pos-canteen-menu">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-xs text-muted-foreground">Executive prices · no GST</p>
        <div className="flex gap-2">
          <Button type="button" variant="outline" size="sm" onClick={() => { setAdding((v) => !v); setProblem(null); }}>
            <Plus className="mr-1 h-3.5 w-3.5" />Add item
          </Button>
          <Button type="button" variant={editing ? 'default' : 'outline'} size="sm" onClick={() => setEditing((v) => !v)}>
            {editing ? 'Done' : 'Edit menu'}
          </Button>
        </div>
      </div>

      {adding ? (
        <div className="grid grid-cols-2 gap-2 rounded-lg border p-3 sm:grid-cols-[1fr_120px_110px_auto]" data-testid="pos-menu-add">
          <Input aria-label="New item name" className="col-span-2 sm:col-span-1" placeholder="Item name" maxLength={80} value={draft.name} onChange={(e) => setDraft({ ...draft, name: e.target.value })} />
          <Input aria-label="New item portion" placeholder="Portion (optional)" maxLength={30} value={draft.portion} onChange={(e) => setDraft({ ...draft, portion: e.target.value })} />
          <Input aria-label="New item price" placeholder="Price ₹" type="number" min="0" step="0.01" inputMode="decimal" value={draft.price} onChange={(e) => setDraft({ ...draft, price: e.target.value })} />
          <Button type="button" className="col-span-2 sm:col-span-1" onClick={addItem}>Save</Button>
          {problem ? <p className="col-span-2 text-sm text-destructive sm:col-span-4">{problem}</p> : null}
        </div>
      ) : null}

      <div className="grid grid-cols-2 gap-2 sm:gap-3 xl:grid-cols-3">
        {shown.map((item) =>
          editing ? (
            <div key={item.id} className="space-y-2 rounded-lg border p-2.5 sm:p-3">
              <p className="font-medium">{item.name}</p>
              {item.portion ? <p className="text-xs text-muted-foreground">{item.portion}</p> : null}
              <div className="flex items-center gap-2">
                <Input
                  aria-label={`Price of ${item.name}`}
                  className="h-9"
                  type="number"
                  min="0"
                  step="0.01"
                  inputMode="decimal"
                  defaultValue={item.price.toFixed(2)}
                  onBlur={(e) => {
                    const value = Number(e.target.value);
                    if (e.target.value.trim() !== '' && Number.isFinite(value) && value >= 0) update(items.map((i) => (i.id === item.id ? { ...i, price: Math.round(value * 100) / 100 } : i)));
                    else e.target.value = item.price.toFixed(2);
                  }}
                />
                <Button type="button" variant="ghost" size="icon" className="h-9 w-9 shrink-0 text-muted-foreground hover:text-destructive" aria-label={`Remove ${item.name} from the menu`} onClick={() => update(items.filter((i) => i.id !== item.id))}>
                  <Trash2 className="h-4 w-4" />
                </Button>
              </div>
            </div>
          ) : (
            <MenuTile key={item.id} item={item} count={counts?.get(menuLineName(item)) ?? 0} onPick={onPick} />
          ),
        )}
      </div>
      {!shown.length ? <p className="py-8 text-center text-sm text-muted-foreground">{term ? 'No menu item matches.' : 'The menu is empty. Use Add item.'}</p> : null}
    </div>
  );
}

/** A menu item to tap; once it is in the cart its tile is outlined and shows how many. */
function MenuTile({ item, count, onPick }: { item: MenuItem; count: number; onPick: (item: MenuItem) => void }) {
  return (
    <button
      type="button"
      className={`relative rounded-lg border p-2.5 text-left transition hover:border-primary hover:bg-accent active:scale-[0.98] sm:p-3 ${count ? 'border-primary bg-primary/5' : ''}`}
      onClick={() => onPick(item)}
    >
      <p className="pr-7 text-sm font-medium leading-snug sm:text-base">{item.name}</p>
      <p className="text-xs text-muted-foreground">{item.portion || ' '}</p>
      <p className="mt-1.5 font-semibold tabular-nums sm:mt-2">{money(item.price)}</p>
      {count ? (
        <span className="absolute right-2 top-2 flex h-6 min-w-6 items-center justify-center rounded-full bg-primary px-1.5 text-xs font-semibold text-primary-foreground tabular-nums" aria-label={`${count} in the cart`}>
          {count}
        </span>
      ) : null}
    </button>
  );
}
