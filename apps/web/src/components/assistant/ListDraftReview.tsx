import { useState } from 'react';
import type { DraftList, DraftListEdit, DraftListLine } from '@/api/assistant';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/cn';

const rupees = (n: number) => `₹${n.toLocaleString('en-IN', { maximumFractionDigits: 2 })}`;
const input =
  'h-8 w-full min-w-0 rounded-md border border-input bg-background px-2 text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-not-allowed disabled:opacity-60';

/** A text or number box that sends its change when the person leaves it (or presses Enter), not on every key. */
function Cell({
  label,
  value,
  kind,
  disabled,
  onCommit,
  className,
}: {
  label: string;
  value: string | number | null;
  kind: 'text' | 'number';
  disabled: boolean;
  onCommit: (value: string | number) => void;
  className?: string;
}) {
  const shown = value === null ? '' : String(value);
  return (
    <input
      aria-label={label}
      className={cn(input, kind === 'number' && 'tabular-nums', className)}
      type="text"
      inputMode={kind === 'number' ? 'decimal' : 'text'}
      defaultValue={shown}
      disabled={disabled}
      onKeyDown={(event) => {
        if (event.key === 'Enter' && !event.nativeEvent.isComposing) event.currentTarget.blur();
        if (event.key === 'Escape') {
          event.currentTarget.value = shown;
          event.currentTarget.blur();
        }
      }}
      onBlur={(event) => {
        const text = event.currentTarget.value.trim();
        if (text === shown.trim()) return;
        if (kind === 'number') {
          const n = Number(text.replace(/,/g, ''));
          // Not a number, or empty: put back what it was rather than send nonsense.
          if (!text || !Number.isFinite(n) || n < 0) {
            event.currentTarget.value = shown;
            return;
          }
          onCommit(n);
        } else if (text) onCommit(text);
        else event.currentTarget.value = shown;
      }}
    />
  );
}

function LineRow({ line, po, sale, count, price, disabled, onEdit }: { line: DraftListLine; po: boolean; sale: boolean; disabled: boolean; count?: boolean; price?: boolean; onEdit: (edits: DraftListEdit[]) => void }) {
  const n = line.index;
  if (line.removed) {
    return (
      <li className="flex items-center justify-between gap-2 rounded-lg border border-dashed border-border px-3 py-2 text-xs text-muted-foreground">
        <span className="min-w-0 truncate">
          <span className="line-through">{n}. {line.name}</span> · left out{line.removedWhy === 'crossed_out' ? ' (crossed out on the paper)' : ''}
        </span>
        <Button type="button" size="sm" variant="ghost" className="h-7 shrink-0 px-2 text-xs" disabled={disabled} onClick={() => onEdit([{ op: 'restore', line: n }])}>
          Put back
        </Button>
      </li>
    );
  }
  const unclear = line.doubts.length > 0;
  // A line written in grams is shown in kilos: a figure typed here is in the unit shown.
  const quantityEdit = (value: number | string): DraftListEdit[] => [{ op: 'set', line: n, field: 'quantity', value }, ...(line.said && line.unit ? [{ op: 'set' as const, line: n, field: 'unit' as const, value: line.unit }] : [])];
  const matched = Boolean(line.productId);
  const choice = matched ? `use:${line.productId}` : line.isNew ? 'new' : '';
  return (
    <li className={cn('rounded-lg border px-3 py-2.5', unclear ? 'border-amber-500/50 bg-amber-500/5' : 'border-border bg-background')} data-testid={`draft-line-${n}`}>
      <div className="flex items-start gap-2">
        <span className="mt-1.5 w-5 shrink-0 text-xs tabular-nums text-muted-foreground">{n}.</span>
        <div className="min-w-0 flex-1 space-y-1.5">
          <Cell label={`Name of line ${n}`} kind="text" value={line.name} disabled={disabled} onCommit={(value) => onEdit([{ op: 'set', line: n, field: 'name', value }])} />
          {(line.said || line.stock) && (
            <p className="text-[11px] text-muted-foreground">{line.said ? `Written as ${line.said.quantity} ${line.said.unit ?? ''}` : `${line.stock!.quantity} ${line.stock!.unit} in stock units`}</p>
          )}
          {line.written && line.written.trim().toLowerCase() !== line.name.trim().toLowerCase() && (
            <p className="truncate text-[11px] text-muted-foreground">On the paper: {line.written}</p>
          )}
          <select
            aria-label={`Product for line ${n}`}
            className={cn(input, 'text-xs', !matched && !line.isNew && 'border-amber-500/60')}
            disabled={disabled}
            value={choice}
            onChange={(event) => {
              const picked = event.target.value;
              if (picked === 'new') onEdit([{ op: 'make_new', line: n, value: true }]);
              else if (picked.startsWith('use:')) {
                const id = picked.slice(4);
                const label = line.suggestions.find((s) => s.id === id)?.label ?? line.label ?? line.name;
                if (id !== line.productId) onEdit([{ op: 'use_product', line: n, productId: id, label }]);
              }
            }}
          >
            {!matched && !line.isNew && <option value="">Not in your products: pick one…</option>}
            {matched && <option value={`use:${line.productId}`}>{line.label ?? line.name}</option>}
            {line.suggestions.filter((s) => s.id !== line.productId).map((s) => (
              <option key={s.id} value={`use:${s.id}`}>{s.label}</option>
            ))}
            {!sale && !count && !price && <option value="new">{matched ? 'Add as a new product instead' : 'Add as a new product'}</option>}
          </select>
          {count && (
            <label className="block text-[11px] text-muted-foreground">
              Quantity{line.unit ? ` (${line.unit})` : ''}
              {line.was != null ? ` · now ${line.was}` : ''}
              <Cell label={`Quantity of line ${n}`} kind="number" value={line.quantity} disabled={disabled} onCommit={(value) => onEdit(quantityEdit(value))} />
            </label>
          )}
          {price && (
            <label className="block text-[11px] text-muted-foreground">
              New selling price{line.was != null ? ` · now ${rupees(line.was)}` : ''}
              <Cell label={`Selling price of line ${n}`} kind="number" value={line.sellingPrice} disabled={disabled} onCommit={(value) => onEdit([{ op: 'set', line: n, field: 'sellingPrice', value }])} />
            </label>
          )}
          <div className={cn('grid gap-2', po ? 'grid-cols-3' : 'grid-cols-2', (count || price) && 'hidden')}>
            {po && (
              <label className="text-[11px] text-muted-foreground">
                Qty
                <Cell label={`Quantity of line ${n}`} kind="number" value={line.quantity} disabled={disabled} onCommit={(value) => onEdit(quantityEdit(value))} />
              </label>
            )}
            {po && (
              <label className="text-[11px] text-muted-foreground">
                Unit
                <Cell label={`Unit of line ${n}`} kind="text" value={line.unit} disabled={disabled} onCommit={(value) => onEdit([{ op: 'set', line: n, field: 'unit', value }])} />
              </label>
            )}
            {po && (
              <label className="text-[11px] text-muted-foreground">
                {sale ? 'Price' : 'Rate'}
                <Cell label={`Rate of line ${n}`} kind="number" value={line.rate} disabled={disabled} onCommit={(value) => onEdit([{ op: 'set', line: n, field: 'rate', value }])} />
              </label>
            )}
            {!po && (
              <label className="text-[11px] text-muted-foreground">
                Unit
                <Cell label={`Unit of line ${n}`} kind="text" value={line.unit} disabled={disabled} onCommit={(value) => onEdit([{ op: 'set', line: n, field: 'unit', value }])} />
              </label>
            )}
            {(line.isNew || !po) && !matched && !sale && !count && !price && (
              <label className="text-[11px] text-muted-foreground">
                Selling price
                <Cell label={`Selling price of line ${n}`} kind="number" value={line.sellingPrice} disabled={disabled} onCommit={(value) => onEdit([{ op: 'set', line: n, field: 'sellingPrice', value }])} />
              </label>
            )}
          </div>
          {po && line.rateFromCatalog && <p className="text-[11px] text-muted-foreground">{sale ? 'The price is the product’s own selling price: the paper had none.' : 'The rate is the product’s own purchase price: the paper had none.'}</p>}
          {unclear && (
            <div className="rounded-md bg-amber-500/10 px-2 py-1.5 text-[11px] text-amber-900 dark:text-amber-200">
              {line.doubts.map((d) => (
                <p key={d.text}>{d.text}</p>
              ))}
              <button type="button" className="mt-1 font-medium underline disabled:opacity-60" disabled={disabled} onClick={() => onEdit([{ op: 'confirm', line: n }])}>
                It is right as shown
              </button>
            </div>
          )}
        </div>
        <button
          type="button"
          className="mt-1 h-6 shrink-0 rounded px-1.5 text-xs text-muted-foreground hover:bg-accent hover:text-foreground disabled:opacity-60"
          aria-label={`Leave out line ${n}`}
          title="Leave this line out"
          disabled={disabled}
          onClick={() => onEdit([{ op: 'remove', line: n }])}
        >
          ✕
        </button>
      </div>
    </li>
  );
}

/**
 * The lines of a draft made from a photo, to check and change before approving: every cell can be edited, a line can be
 * pointed at another product, added as a new one or left out. No AI is used; each change goes to the server, which checks it.
 * What still blocks approval is listed at the top.
 */
export function ListDraftReview({
  list,
  readOnly,
  saving,
  onEdit,
}: {
  list: DraftList;
  readOnly: boolean;
  saving: boolean;
  onEdit: (edits: DraftListEdit[]) => void;
}) {
  // Made for a customer or against a supplier on file.
  const sale = ['sales_order', 'quotation', 'customer_return', 'delivery_note'].includes(list.action);
  // An order or quotation can bring a new product with it; a return or delivery note cannot.
  const mayAddNew = !sale || list.action === 'sales_order' || list.action === 'quotation';
  const supplierNote = list.action === 'supplier_return' || list.action === 'supplier_bill';
  // Orders and quotations have quantities, prices, a party and a date; a new-products list has none of those.
  // A stock count or opening stock is quantities only; a price change is prices only.
  const count = ['stocktake', 'opening_stock', 'delivery_note', 'supplier_return', 'goods_issue', 'gi_return'].includes(list.action);
  const price = list.action === 'price_change';
  const po = list.action !== 'add_products' && !count && !price;
  const party = sale ? (list.customer ?? null) : list.supplier;
  const partyNote = sale ? (party && !list.customerOnFile ? ' (new: added when you approve)' : '') : party && !list.supplierOnFile ? (list.supplierIsNew ? ' (new: added when you approve)' : ' (not on file: the order carries this name)') : '';
  const disabled = readOnly || saving;
  const [showAll, setShowAll] = useState(false);
  const active = list.lines.filter((l) => !l.removed);
  const unknown = active.some((l) => !l.productId && !l.isNew);
  const newWithoutPrice = active.some((l) => l.isNew && l.sellingPrice === null && l.rate !== null);
  const lines = showAll || list.lines.length <= 12 ? list.lines : list.lines.slice(0, 12);
  return (
    <div className="space-y-3" data-testid="ai-assistant-list">
      {po && (
        <div className="grid grid-cols-2 gap-2">
          <label className="col-span-2 text-[11px] text-muted-foreground sm:col-span-1">
            {sale ? 'Customer' : 'Supplier'}
            {partyNote}
            <Cell
              key={`party-${list.version}`}
              label={sale ? 'Customer' : 'Supplier'}
              kind="text"
              value={party ?? ''}
              disabled={disabled}
              onCommit={(value) => onEdit([{ op: 'header', field: sale ? 'customer' : 'supplier', value: String(value) }])}
            />
          </label>
          <label className="col-span-2 text-[11px] text-muted-foreground sm:col-span-1">
            Date
            <input
              aria-label={list.action === 'quotation' ? 'Quote date' : 'Order date'}
              type="date"
              key={`date-${list.version}`}
              className={input}
              defaultValue={list.date}
              disabled={disabled}
              onBlur={(event) => {
                const value = event.currentTarget.value;
                if (value && value !== list.date) onEdit([{ op: 'header', field: 'date', value }]);
              }}
            />
          </label>
        </div>
      )}
      {count && (sale || supplierNote) && (
        <label className="block text-[11px] text-muted-foreground">
          {sale ? 'Customer' : 'Supplier'}
          <Cell
            key={`party-${list.version}`}
            label={sale ? 'Customer' : 'Supplier'}
            kind="text"
            value={(sale ? list.customer : list.supplier) ?? ''}
            disabled={disabled}
            onCommit={(value) => onEdit([{ op: 'header', field: sale ? 'customer' : 'supplier', value: String(value) }])}
          />
        </label>
      )}
      {(list.asks ?? []).map((ask) => (
        <label key={`${ask.field}-${list.version}`} className="block text-[11px] text-muted-foreground">
          {ask.question}
          <select
            aria-label={ask.label}
            className={input}
            disabled={disabled || ask.options.length === 0}
            value={ask.chosen?.id ?? ''}
            onChange={(event) => {
              if (event.target.value) onEdit([{ op: 'header', field: ask.field, value: event.target.value }]);
            }}
          >
            {!ask.chosen && <option value="">{ask.options.length ? 'Choose…' : 'Nothing to choose'}</option>}
            {ask.options.map((o) => (
              <option key={o.id} value={o.id}>{o.label}</option>
            ))}
          </select>
        </label>
      ))}
      {list.openingStock !== undefined && !readOnly && (
        <label className="flex items-center gap-2 text-[11px] text-muted-foreground">
          <input type="checkbox" checked={list.openingStock} disabled={disabled} onChange={(event) => onEdit([{ op: 'record_opening_stock', value: event.target.checked }])} />
          Record the quantities as opening stock
        </label>
      )}
      {list.lines.some((l) => l.guessed && !l.removed) && (
        <p className="text-[11px] text-amber-700 dark:text-amber-300">
          Closest matches, please check: {list.lines.filter((l) => l.guessed && !l.removed).map((l) => `line ${l.index} “${l.written}”`).join(', ')}
        </p>
      )}
      {list.blockers.length > 0 && (
        <div role="status" className="rounded-lg border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-xs text-amber-900 dark:text-amber-200">
          <p className="font-medium">Fix these before you can approve:</p>
          <ul className="mt-1 list-disc space-y-0.5 pl-4">
            {list.blockers.slice(0, 6).map((b) => (
              <li key={b.text}>{b.text}</li>
            ))}
          </ul>
          {list.blockers.length > 6 && <p className="mt-1">…and {list.blockers.length - 6} more.</p>}
        </div>
      )}
      {!readOnly && mayAddNew && !supplierNote && !count && !price && (unknown || newWithoutPrice) && (
        <div className="flex flex-wrap gap-2">
          {unknown && (
            <Button type="button" size="sm" variant="outline" disabled={disabled} onClick={() => onEdit([{ op: 'add_new_products' }])}>
              Add the unknown ones as new products
            </Button>
          )}
          {newWithoutPrice && (
            <Button type="button" size="sm" variant="outline" disabled={disabled} onClick={() => onEdit([{ op: 'selling_price_same_as_purchase' }])}>
              Selling price = purchase price
            </Button>
          )}
        </div>
      )}
      <ul className="space-y-2">
        {lines.map((line) => (
          <LineRow key={`${line.index}-${list.version}`} line={line} po={po} sale={sale || supplierNote} count={count} price={price} disabled={disabled} onEdit={onEdit} />
        ))}
      </ul>
      {!showAll && list.lines.length > lines.length && (
        <button type="button" className="text-xs font-medium text-primary underline" onClick={() => setShowAll(true)}>
          Show all {list.lines.length} lines
        </button>
      )}
      <p className="text-xs text-muted-foreground">
        {active.length} line{active.length === 1 ? '' : 's'}
        {po && list.total !== null ? ` · total ${rupees(list.total)}` : ''}
        {saving ? ' · saving…' : ''}
      </p>
    </div>
  );
}
