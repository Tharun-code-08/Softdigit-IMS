import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Plus, Trash2 } from '@/components/ui/icons';
import { usePosMenu } from '@/hooks/use-pos-menu';
import { menuItemProblem, menuLineName, type MenuItem } from '@/lib/canteen-menu';

const money = (value: number) => `₹${value.toFixed(2)}`;
const roundPrice = (typed: string) => Math.round(Number(typed) * 100) / 100;

/**
 * The till's canteen menu: tap an item to add it to the cart. "Add item" puts a new one on the menu; "Edit menu"
 * changes prices or takes items off. Saved for the branch: all its computers show the change, the other branches stay
 * as they are. `counts`: how many of each item are in the cart, by its line name, shown on its tile.
 */
export function CanteenMenu({ shopId, ...props }: Omit<CanteenMenuProps, 'shopId'> & { shopId: string | null | undefined }) {
  if (!shopId) return <p className="py-8 text-center text-sm text-muted-foreground">Your account has no branch, so there is no menu to show.</p>;
  // A fresh menu for each branch: a price box still open from the last branch must not save its price into this one.
  return <BranchMenu key={`${props.companyId}:${shopId}`} shopId={shopId} {...props} />;
}

type CanteenMenuProps = { companyId: string; shopId: string; canEdit: boolean; search: string; onPick: (item: MenuItem) => void; counts?: ReadonlyMap<string, number> };

function BranchMenu({ companyId, shopId, canEdit, search, onPick, counts }: CanteenMenuProps) {
  const [editing, setEditing] = useState(false);
  const { items, shared, failed, refresh, failures, change } = usePosMenu({ companyId, shopId }, editing);
  const [adding, setAdding] = useState(false);
  const [draft, setDraft] = useState({ name: '', portion: '', price: '' });
  const [problem, setProblem] = useState<string | null>(null);

  if (failed)
    return (
      <div className="space-y-3 py-8 text-center" role="alert">
        <p className="text-sm text-muted-foreground">The menu could not be loaded.</p>
        <Button type="button" variant="outline" size="sm" onClick={refresh}>Try again</Button>
      </div>
    );
  if (!items) return <p className="py-8 text-center text-sm text-muted-foreground" role="status">Loading the menu…</p>;

  const addItem = () => {
    const issue = menuItemProblem(draft.name, draft.price);
    if (issue) return setProblem(issue);
    const added = { id: `item-${crypto.randomUUID()}`, name: draft.name.trim(), portion: draft.portion.trim(), price: roundPrice(draft.price) };
    setProblem(null);
    change.mutate((menu) => [...menu, added], {
      onSuccess: () => {
        setDraft({ name: '', portion: '', price: '' });
        setAdding(false);
      },
    });
  };

  const changePrice = (item: MenuItem, box: HTMLInputElement) => {
    if (menuItemProblem(item.name, box.value)) box.value = item.price.toFixed(2);
    const price = roundPrice(box.value);
    // Only a price that was changed: leaving a box as it was must not undo another computer's change.
    if (price === item.price) return;
    change.mutate((menu) => menu.map((i) => (i.id === item.id ? { ...i, price } : i)));
  };

  // These would be this computer's own prices, which nobody has confirmed for the branch.
  if (!canEdit && !shared) {
    return <p className="text-sm text-muted-foreground" role="status" data-testid="pos-menu-not-shared">This branch has no shared menu yet. Ask the Owner to open the till and press “Share this menu”.</p>;
  }

  const term = search.trim().toLowerCase();
  const shown = term ? items.filter((item) => `${item.name} ${item.portion}`.toLowerCase().includes(term)) : items;

  return (
    <div className="space-y-4" data-testid="pos-canteen-menu">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-xs text-muted-foreground">Executive prices · no GST</p>
        {canEdit ? <div className="flex gap-2">
          <Button type="button" variant="outline" size="sm" onClick={() => { setAdding((v) => !v); setProblem(null); }}>
            <Plus className="mr-1 h-3.5 w-3.5" />Add item
          </Button>
          <Button type="button" variant={editing ? 'default' : 'outline'} size="sm" onClick={() => { if (!editing) refresh(); setEditing(!editing); }}>
            {editing ? 'Done' : 'Edit menu'}
          </Button>
        </div> : null}
      </div>

      {canEdit && !shared ? (
        <div className="flex items-center justify-between gap-2 rounded-lg border border-dashed p-3" data-testid="pos-menu-share">
          <p className="min-w-0 flex-1 text-sm text-muted-foreground">These prices are only on this computer. Share them if they are right for this branch; its other computers will then show the same menu.</p>
          <Button type="button" size="sm" disabled={change.isPending} onClick={() => change.mutate('share')}>Share this menu</Button>
        </div>
      ) : null}

      {adding ? (
        <div className="grid grid-cols-2 gap-2 rounded-lg border p-3 sm:grid-cols-[1fr_120px_110px_auto]" data-testid="pos-menu-add">
          <Input aria-label="New item name" className="col-span-2 sm:col-span-1" placeholder="Item name" maxLength={80} value={draft.name} onChange={(e) => setDraft({ ...draft, name: e.target.value })} />
          <Input aria-label="New item portion" placeholder="Portion (optional)" maxLength={30} value={draft.portion} onChange={(e) => setDraft({ ...draft, portion: e.target.value })} />
          <Input aria-label="New item price" placeholder="Price ₹" type="number" min="0" step="0.01" inputMode="decimal" value={draft.price} onChange={(e) => setDraft({ ...draft, price: e.target.value })} />
          <Button type="button" className="col-span-2 sm:col-span-1" disabled={change.isPending} onClick={addItem}>Save</Button>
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
                  key={`${item.price}:${failures}`}
                  aria-label={`Price of ${item.name}`}
                  className="h-9"
                  type="number"
                  min="0"
                  step="0.01"
                  inputMode="decimal"
                  defaultValue={item.price.toFixed(2)}
                  onBlur={(e) => changePrice(item, e.target)}
                />
                <Button type="button" variant="ghost" size="icon" className="h-9 w-9 shrink-0 text-muted-foreground hover:text-destructive" aria-label={`Remove ${item.name} from the menu`} onClick={() => change.mutate((menu) => menu.filter((i) => i.id !== item.id))}>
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
