import { useState } from 'react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { getApiErrorMessage } from '@/lib/api-error';
import { type ProductUnitInput, unitLine, useAddStandardUoms, useCreateUom, useProductUnits, useSaveProductUnits, useUoms } from '@/hooks/use-units';

type Row = { uomId: string; factor: string; isPurchaseDefault: boolean; isSalesDefault: boolean };
const selectClass = 'h-9 w-full rounded-md border border-input bg-background px-2 text-sm';

/**
 * B3.1a: the other units a product is bought or sold in (a box of 12 pieces), each with how many stock units it
 * holds, and which one purchase and sales documents start in. The product's own unit stays its stock unit.
 */
export function ProductUnitsPanel({ productId, canEdit }: { productId: string; canEdit: boolean }) {
  const query = useProductUnits(productId);
  const uoms = useUoms().data ?? [];
  const save = useSaveProductUnits();
  const addStandard = useAddStandardUoms();
  const createUom = useCreateUom();
  const [rows, setRows] = useState<Row[] | null>(null);
  const [draft, setDraft] = useState({ code: '', name: '', wholeNumber: true });
  const data = query.data;
  if (!data) return null;

  const stock = data.stockUnit.trim().toUpperCase();
  const wholeStock = uoms.find((u) => u.code === stock)?.wholeNumber ?? false;
  const codeOf = (id: string) => uoms.find((u) => u.id === id)?.code ?? data.units.find((u) => u.uomId === id)?.uom.code ?? '';

  if (!rows) {
    return (
      <div className="space-y-2" data-testid="product-units">
        <div className="flex items-center justify-between gap-2">
          <p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">Other units</p>
          {canEdit ? (
            <Button size="sm" variant="ghost" onClick={() => setRows(data.units.map((u) => ({ uomId: u.uomId, factor: String(Number(u.factor)), isPurchaseDefault: u.isPurchaseDefault, isSalesDefault: u.isSalesDefault })))}>
              {data.units.length ? 'Edit' : 'Add a unit'}
            </Button>
          ) : null}
        </div>
        {data.units.length ? (
          <ul className="space-y-1 text-sm">
            {data.units.map((u) => (
              <li key={u.uomId} className="flex flex-wrap items-center gap-2">
                <span className="tabular-nums">{unitLine(u.uom.code, u.factor, stock)}</span>
                {u.isPurchaseDefault ? <span className="rounded bg-muted px-1.5 py-0.5 text-[11px]">Bought in</span> : null}
                {u.isSalesDefault ? <span className="rounded bg-muted px-1.5 py-0.5 text-[11px]">Sold in</span> : null}
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-sm text-muted-foreground">Bought and sold in {stock} only.</p>
        )}
      </div>
    );
  }

  const set = (index: number, patch: Partial<Row>) => setRows((all) => all!.map((row, i) => (i === index ? { ...row, ...patch } : patch.isPurchaseDefault || patch.isSalesDefault ? { ...row, ...(patch.isPurchaseDefault ? { isPurchaseDefault: false } : {}), ...(patch.isSalesDefault ? { isSalesDefault: false } : {}) } : row)));
  const choosable = (index: number) => uoms.filter((u) => u.code !== stock && (u.isActive || rows[index]?.uomId === u.id) && !rows.some((row, i) => i !== index && row.uomId === u.id));
  const problem = (() => {
    for (const row of rows) {
      if (!row.uomId) return 'Choose a unit for each row';
      const factor = Number(row.factor);
      if (!(factor > 0)) return `Say how many ${stock} one ${codeOf(row.uomId)} holds`;
      if (wholeStock && !Number.isInteger(factor)) return `${stock} is counted in whole numbers, so one ${codeOf(row.uomId)} holds a whole number of them`;
    }
    return null;
  })();
  const submit = () => {
    const units: ProductUnitInput[] = rows.map((row) => ({ uomId: row.uomId, factor: Number(row.factor), isPurchaseDefault: row.isPurchaseDefault, isSalesDefault: row.isSalesDefault }));
    save.mutate({ productId, units }, { onSuccess: () => { setRows(null); toast.success('Units saved'); }, onError: (error) => toast.error(getApiErrorMessage(error, 'Could not save the units')) });
  };
  const newUnit = () =>
    createUom.mutate(
      { code: draft.code.trim().toUpperCase(), name: draft.name.trim() || draft.code.trim().toUpperCase(), wholeNumber: draft.wholeNumber },
      { onSuccess: (uom) => { setRows((all) => [...all!, { uomId: uom.id, factor: '', isPurchaseDefault: false, isSalesDefault: false }]); setDraft({ code: '', name: '', wholeNumber: true }); }, onError: (error) => toast.error(getApiErrorMessage(error, 'Could not add the unit')) },
    );

  return (
    <div className="space-y-3 rounded-lg border p-3" data-testid="product-units-form">
      <p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">Other units · stock is kept in {stock}</p>
      {!uoms.length ? (
        <div className="space-y-2 text-sm">
          <p className="text-muted-foreground">No units yet.</p>
          <Button size="sm" variant="outline" disabled={addStandard.isPending} onClick={() => addStandard.mutate(undefined, { onError: (error) => toast.error(getApiErrorMessage(error, 'Could not add the units')) })}>Add the standard units</Button>
        </div>
      ) : null}
      {rows.map((row, index) => (
        <div key={index} className="space-y-2 rounded-md bg-muted/40 p-2" data-testid={`unit-row-${index}`}>
          <div className="grid grid-cols-[1fr_auto_1fr_auto] items-center gap-2 text-sm">
            <select aria-label={`Unit ${index + 1}`} className={selectClass} value={row.uomId} onChange={(e) => set(index, { uomId: e.target.value })}>
              <option value="">Unit…</option>
              {choosable(index).map((u) => <option key={u.id} value={u.id}>{u.code} · {u.name}</option>)}
            </select>
            <span className="text-muted-foreground">holds</span>
            <Input aria-label={`${stock} in unit ${index + 1}`} type="number" inputMode="decimal" min="0" step={wholeStock ? '1' : 'any'} value={row.factor} onChange={(e) => set(index, { factor: e.target.value })} />
            <span className="text-muted-foreground">{stock}</span>
          </div>
          <div className="flex flex-wrap items-center gap-4 text-xs">
            <label className="flex items-center gap-1.5"><input type="checkbox" className="h-4 w-4 accent-primary" checked={row.isPurchaseDefault} onChange={(e) => set(index, { isPurchaseDefault: e.target.checked })} />Buy in this unit</label>
            <label className="flex items-center gap-1.5"><input type="checkbox" className="h-4 w-4 accent-primary" checked={row.isSalesDefault} onChange={(e) => set(index, { isSalesDefault: e.target.checked })} />Sell in this unit</label>
            <Button size="sm" variant="ghost" className="ml-auto h-7" onClick={() => setRows((all) => all!.filter((_, i) => i !== index))}>Remove</Button>
          </div>
        </div>
      ))}
      {uoms.length ? (
        <div className="flex flex-wrap items-end gap-2">
          <Button size="sm" variant="outline" onClick={() => setRows((all) => [...all!, { uomId: '', factor: '', isPurchaseDefault: false, isSalesDefault: false }])}>Add a unit</Button>
          <span className="text-xs text-muted-foreground">or a new one:</span>
          <Input aria-label="New unit code" className="h-8 w-20" placeholder="TRAY" maxLength={20} value={draft.code} onChange={(e) => setDraft({ ...draft, code: e.target.value })} />
          <Input aria-label="New unit name" className="h-8 w-32" placeholder="Tray" maxLength={60} value={draft.name} onChange={(e) => setDraft({ ...draft, name: e.target.value })} />
          <label className="flex items-center gap-1.5 text-xs"><input type="checkbox" className="h-4 w-4 accent-primary" checked={draft.wholeNumber} onChange={(e) => setDraft({ ...draft, wholeNumber: e.target.checked })} />Whole numbers</label>
          <Button size="sm" variant="outline" disabled={!draft.code.trim() || createUom.isPending} onClick={newUnit}>Create</Button>
        </div>
      ) : null}
      {problem ? <p className="text-xs text-muted-foreground" role="status">{problem}</p> : null}
      <div className="flex gap-2">
        <Button size="sm" disabled={problem !== null || save.isPending} onClick={submit}>Save units</Button>
        <Button size="sm" variant="ghost" onClick={() => setRows(null)}>Cancel</Button>
      </div>
    </div>
  );
}
