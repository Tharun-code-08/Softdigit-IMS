import { useEffect, useMemo, useRef, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { BarcodeInput } from '@/components/shared/barcode-input';
import { ConfirmDialog } from '@/components/shared/confirm-dialog';
import { SearchInput } from '@/components/shared/search-input';
import { SerialPicker } from '@/components/serials/SerialPicker';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { useModuleUsable } from '@/hooks/use-module-config';
import { lookupBarcode } from '@/hooks/use-barcodes';
import { serialNeed } from '@/hooks/use-serial-numbers';
import { useSerialSaves, type SerialSaves } from '@/hooks/use-serial-saves';
import { stocktakeKeys, useCountAction, useSaveLine, type LinePatch } from '@/hooks/use-stocktakes';
import { getApiErrorMessage } from '@/lib/api-error';
import { cn } from '@/lib/cn';
import { difference, matchesSearch, quantityToSave, type CountDetail, type CountLine } from '@/lib/stocktake';
import { LineList, ProductName } from './LineList';

/** Counting: blind, one save per line, only when the number changes. */
export function CountingPanel({ count }: { count: CountDetail }) {
  const save = useSaveLine(count.id);
  const action = useCountAction(count.id);
  const queries = useQueryClient();
  const serialsOn = useModuleUsable()('serials');
  const [search, setSearch] = useState('');
  const [onlyLeft, setOnlyLeft] = useState(false);
  const [confirmZero, setConfirmZero] = useState(false);
  const serials = useSerialSaves(
    (itemId, serialNumbers) => save.mutateAsync({ itemId, patch: { serialNumbers } }),
    (error) => toast.error(getApiErrorMessage(error, 'Could not save the serials')),
  );
  // Saves under way: Submit waits for them, so a number just typed is never left behind.
  const pending = useRef(new Set<Promise<unknown>>());
  const failed = useRef(false);

  const recount = count.items.filter((l) => l.recountRequired);
  const countable = recount.length ? recount : count.items;
  const left = countable.filter((l) => !l.countedAt).length;
  const lines = useMemo(
    () => countable.filter((l) => matchesSearch(l, search) && (!onlyLeft || !l.countedAt)),
    [countable, search, onlyLeft],
  );

  function saveLine(line: CountLine, patch: LinePatch) {
    const run = save.mutateAsync({ itemId: line.id, patch }).catch((error) => {
      failed.current = true;
      toast.error(`${line.product?.productCode ?? 'Line'}: ${getApiErrorMessage(error, 'Could not save the count')}`);
    });
    pending.current.add(run);
    void run.finally(() => pending.current.delete(run));
    return run;
  }

  /** Each scan adds one to that product's count. */
  const scanned = useRef(new Map<string, number>());
  async function onScan(code: string) {
    try {
      const found = await lookupBarcode(code, 'LOOKUP', count.shopId);
      const line = found.found ? countable.find((l) => l.productId === found.product.id) : undefined;
      if (!line) {
        toast.error(found.found ? `${found.product.productCode} is not part of this count` : `Unknown barcode: ${code}`);
        return;
      }
      // Scans arrive faster than saves answer: keep the running number here.
      const next = (scanned.current.get(line.id) ?? (line.countedAt ? Number(line.countedQty) : 0)) + 1;
      scanned.current.set(line.id, next);
      setSearch(line.product?.productCode ?? '');
      await saveLine(line, { countedQty: next });
    } catch (error) {
      toast.error(getApiErrorMessage(error, 'Could not look up the barcode'));
    }
  }

  /** How many lines are still to count, after every save under way has answered; null when one of them failed. */
  async function leftAfterSaving(): Promise<number | null> {
    failed.current = false;
    await Promise.all([...pending.current]);
    // A save that failed has said so; the count on screen is not what the server holds.
    if (!(await serials.flush()) || failed.current) return null;
    const items = queries.getQueryData<CountDetail>(stocktakeKeys.detail(count.id))?.items ?? count.items;
    const lines = items.some((l) => l.recountRequired) ? items.filter((l) => l.recountRequired) : items;
    return lines.filter((l) => !l.countedAt).length;
  }

  async function onSubmit() {
    // Pressing Submit straight after typing: the last number must count before anything is asked.
    const remaining = await leftAfterSaving();
    if (remaining === null) return;
    if (remaining) setConfirmZero(true);
    else await submit(false);
  }

  async function submit(zeroUncounted: boolean) {
    if (!(await serials.flush())) return;
    action.mutate(
      { action: 'submit', body: zeroUncounted ? { zeroUncounted: true } : {} },
      {
        onSuccess: () => toast.success('Sent for approval'),
        onError: (error) => toast.error(getApiErrorMessage(error, 'Could not send the count')),
        onSettled: () => setConfirmZero(false),
      },
    );
  }

  return (
    <div className="space-y-3">
      <p className="text-xs text-muted-foreground">
        System quantities are hidden while you count. Goods picked but not yet billed, and counts typed in later from paper, can show false differences: recount those.
      </p>
      {count.status === 'REJECTED' && count.rejectionReason ? (
        <p className="rounded-lg border border-rose-300 bg-rose-50 p-3 text-sm text-rose-900 dark:border-rose-500/30 dark:bg-rose-500/10 dark:text-rose-200" role="status">
          Sent back: {count.rejectionReason.replace(/[.\s]+$/, '')}.
          {recount.length ? ` Count ${recount.length === 1 ? 'this line' : `these ${recount.length} lines`} again.` : ' Correct what is needed and send it again.'}
        </p>
      ) : null}
      <div className="sticky top-0 z-10 -mx-1 space-y-2 bg-background px-1 py-2">
        <div className="flex items-center justify-between gap-2 text-sm">
          <strong data-testid="count-progress">{countable.length - left} of {countable.length} counted</strong>
          <Button variant="ghost" size="sm" aria-pressed={onlyLeft} onClick={() => setOnlyLeft((v) => !v)}>
            {onlyLeft ? 'Show all lines' : 'Show uncounted only'}
          </Button>
        </div>
        <div className="h-1.5 overflow-hidden rounded-full bg-muted" aria-hidden>
          <div className="h-full bg-primary" style={{ width: `${countable.length ? ((countable.length - left) / countable.length) * 100 : 0}%` }} />
        </div>
        <div className="grid gap-2 sm:grid-cols-2">
          <SearchInput value={search} onChange={setSearch} placeholder="Find a product…" />
          <BarcodeInput onScan={(code) => void onScan(code)} allowRepeatScans autoFocus={false} placeholder="Scan a barcode to add 1" />
        </div>
      </div>

      <LineList lines={lines} empty={search || onlyLeft ? 'No line matches.' : 'This count has no products.'}>
        {(line) => (
          <CountRow line={line} shopId={count.shopId} serials={serialsOn ? serials : null} onSave={(patch) => { scanned.current.delete(line.id); return saveLine(line, patch); }} />
        )}
      </LineList>

      <div className="m-sticky-actions flex justify-end pt-2 sm:pr-40">
        <Button className="w-full sm:w-auto" disabled={action.isPending} onClick={() => void onSubmit()}>
          Submit for approval
        </Button>
      </div>
      <ConfirmDialog
        open={confirmZero}
        onOpenChange={setConfirmZero}
        title={`${left} line${left === 1 ? ' is' : 's are'} not counted`}
        description="Go back and count them, or record every one of them as 0. Recording 0 writes that stock off when the count is approved."
        confirmLabel="Set the rest to 0 and submit"
        cancelLabel="Keep counting"
        variant="destructive"
        acknowledge="These products really have no stock"
        loading={action.isPending}
        onConfirm={() => void submit(true)}
      />
    </div>
  );
}

function CountRow({ line, shopId, serials, onSave }: { line: CountLine; shopId: string; serials: SerialSaves | null; onSave: (patch: LinePatch) => Promise<unknown> }) {
  const shown = line.countedAt ? String(Number(line.countedQty)) : '';
  const [typed, setTyped] = useState(shown);
  const [saving, setSaving] = useState(false);
  // A scan or a reload changes the saved number under the box.
  useEffect(() => setTyped(shown), [shown]);

  async function commit() {
    const value = quantityToSave(typed, line);
    if (value === null) {
      // Nothing to save: an emptied box keeps the saved count.
      setTyped(shown);
      return;
    }
    setSaving(true);
    await onSave({ countedQty: value });
    setSaving(false);
  }

  const name = line.product?.description ?? line.productId;
  // The serial question needs the system figure, which the server shows for this line once it is counted.
  const need = serials ? serialQuestion(line) : null;

  return (
    <div className="space-y-2">
      <div className="flex items-start gap-3">
        <div className="min-w-0 flex-1">
          <ProductName line={line} />
          <p className={cn('mt-0.5 text-xs', line.countedAt ? 'text-emerald-700 dark:text-emerald-400' : 'text-amber-700 dark:text-amber-400')}>
            {saving ? 'Saving…' : line.countedAt ? 'Counted' : line.recountRequired ? 'Count again' : 'Not counted'}
          </p>
        </div>
        <Input
          className="h-11 w-28 text-right text-base tabular-nums"
          type="number"
          min="0"
          step="any"
          inputMode="decimal"
          aria-label={`Counted quantity for ${name}`}
          value={typed}
          onChange={(e) => setTyped(e.target.value)}
          onBlur={() => void commit()}
          onKeyDown={(e) => {
            if (e.key === 'Enter') e.currentTarget.blur();
          }}
        />
        {line.product?.uom ? <span className="w-8 pt-3 text-xs text-muted-foreground">{line.product.uom}</span> : null}
      </div>
      {need && serials ? <SerialLine line={line} shopId={shopId} need={need} saves={serials} /> : null}
    </div>
  );
}

export function SerialLine({ line, shopId, need, saves }: { line: CountLine; shopId: string; need: ReturnType<typeof serialNeed>; saves: SerialSaves }) {
  const [chosen, setChosen] = useState<string[]>(() => saves.latest(line.id) ?? line.serialNumbers ?? []);
  const name = line.product?.description ?? line.productId;
  const missing = need.kind === 'missing';
  return (
    <div className="space-y-1 rounded-md bg-muted/40 p-2">
      <SerialPicker
        productId={line.productId}
        shopId={shopId}
        quantity={missing ? need.need : need.extra}
        value={chosen}
        onChange={(serials) => {
          setChosen(serials);
          saves.change(line.id, serials);
        }}
        label={missing ? `Serials missing for ${name}` : `Serials found for ${name}`}
        showStock={missing}
      />
      <p className="text-[11px] text-muted-foreground">
        {missing ? `Name at least ${need.need} missing serial number${need.need === 1 ? '' : 's'}.` : `Optional: name up to ${need.extra} unit${need.extra === 1 ? '' : 's'} found without a serial.`}
      </p>
    </div>
  );
}

/** How many serials a counted line asks for; null when it asks for none. */
export function serialQuestion(line: CountLine) {
  if (!line.product?.isSerialised || difference(line) === null) return null;
  const need = serialNeed({ countedQty: Number(line.countedQty), expectedQty: Number(line.expectedQty), serialTracked: line.serialTracked, serialOnHand: line.serialOnHand });
  return need.need > 0 || need.extra > 0 || (line.serialNumbers ?? []).length > 0 ? need : null;
}
