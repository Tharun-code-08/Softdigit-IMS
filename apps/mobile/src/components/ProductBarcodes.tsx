import { useRef, useState } from 'react';
import { router, type Href } from 'expo-router';
import { BarcodeScanner } from '@/components/BarcodeScanner';
import { confirmAction } from '@/components/ConfirmSheet';
import { Buttons, Item, Section, Statuses, Words } from '@/components/kit/Parts';
import { ProblemText } from '@/components/ProblemText';
import { showToast } from '@/components/Toast';
import { Button, Muted } from '@/components/ui';
import { useActionContext } from '@/hooks/use-actions';
import { barcodeFromCode, linkBarcode, makeMainBarcode, refreshBarcodes, removeBarcode, useProductBarcodes, type ProductBarcodeRow } from '@/hooks/use-barcodes';
import type { Product } from '@/hooks/use-products';
import { barcodeKind } from '@/lib/barcode-words';
import { describeError, NotSentError } from '@/lib/errors';
import { isOnline } from '@/lib/network';
import { NOT_SENT_OFFLINE } from '@/lib/save-once';
import { useProductExtrasStore } from '@/store/productExtrasStore';

/** The codes that a scan finds this product by: add one, make one, say which is the main one, print labels. */
export function ProductBarcodes({ product: { id, productCode, description }, canChange }: { product: Product; canChange: boolean }) {
  const query = useProductBarcodes(id);
  const rows = query.data ?? [];
  /** The code that the product was made for, when it could not be linked. */
  const waiting = useProductExtrasStore((state) => state.codes[id]);
  const setCode = useProductExtrasStore((state) => state.setCode);
  const canPrint = useActionContext().sees('barcode-print');
  const [isScanning, setScanning] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  // A second quick tap comes before the button is drawn as busy.
  const isBusy = useRef(false);

  /** All of these can be sent twice without harm. */
  async function run(what: string, said: string, work: () => Promise<unknown>): Promise<void> {
    if (isBusy.current) return;
    isBusy.current = true;
    setBusy(what);
    setProblem(null);
    try {
      if (!isOnline()) throw new NotSentError(NOT_SENT_OFFLINE);
      await work();
      showToast(said);
    } catch (error) {
      setProblem(describeError(error).message);
    } finally {
      isBusy.current = false;
      setBusy(null);
      void refreshBarcodes();
    }
  }

  const link = (code: string) => run('link', `Barcode ${code} added`, async () => {
    const end = await linkBarcode(id, code);
    if (end.end !== 'linked') throw new Error(end.message);
    if (waiting?.code === code) setCode(id, null);
  });

  async function remove({ id: barcodeId, barcode }: ProductBarcodeRow): Promise<void> {
    const isSure = await confirmAction({ title: `Remove barcode ${barcode}?`, message: `A scan of it then no longer finds ${description}.`, confirmLabel: 'Remove', tone: 'danger', icon: 'trash-outline' });
    if (!isSure) return;
    await run(barcodeId, 'Barcode removed', () =>
      removeBarcode(barcodeId).catch((error: unknown) => {
        // It is gone already, such as after an answer that got lost.
        if (describeError(error).status !== 404) throw error;
      }),
    );
  }

  const hasOfCode = rows.some(({ barcodeType, uom }) => barcodeType === 'INTERNAL' && !uom);
  return (
    <Section title="Barcodes">
      {waiting ? (
        <>
          <Words>{`The code ${waiting.code} is not linked. ${waiting.problem}`}</Words>
          {canChange ? (
            <Buttons>
              <Button label="Link it" size="sm" fullWidth={false} onPress={() => void link(waiting.code)} loading={busy === 'link'} disabled={busy !== null} />
              <Button label="Leave it" variant="ghost" size="sm" fullWidth={false} onPress={() => setCode(id, null)} disabled={busy !== null} />
            </Buttons>
          ) : null}
        </>
      ) : null}
      {query.data === undefined && query.isError ? (
        <Buttons>
          <Muted>{`Could not load the barcodes. ${describeError(query.error).message}`}</Muted>
          <Button label="Try again" variant="secondary" size="sm" fullWidth={false} onPress={() => void query.refetch()} />
        </Buttons>
      ) : query.data === undefined ? <Muted>Loading…</Muted> : rows.length === 0 ? <Muted>{`No barcodes yet. A scan also finds the product by its code, ${productCode}.`}</Muted> : null}
      {rows.map((row, index) => (
        <Item key={row.id} first={index === 0 && !waiting}>
          <Words tone="strong">{row.barcode}</Words>
          <Statuses statuses={[...(row.isPrimary ? [{ label: 'Main', tone: 'primary' as const }] : []), { label: barcodeKind(row.barcodeType), tone: 'default' as const }]} />
          {row.uom ? <Muted>{`On a pack: ${row.uom.code.toLowerCase()}`}</Muted> : null}
          {row.supplier ? <Muted>{`Supplier: ${row.supplier.supplierName}`}</Muted> : null}
          {canChange ? (
            <Buttons>
              {row.isPrimary || row.uom ? null : <Button label="Make this the main one" variant="ghost" size="sm" fullWidth={false} accessibilityLabel={`Make ${row.barcode} the main barcode`} onPress={() => void run(`main:${row.id}`, `${row.barcode} is the main barcode now`, () => makeMainBarcode(row.id))} loading={busy === `main:${row.id}`} disabled={busy !== null} />}
              <Button label="Remove" variant="ghost" size="sm" fullWidth={false} accessibilityLabel={`Remove barcode ${row.barcode}`} onPress={() => void remove(row)} loading={busy === row.id} disabled={busy !== null} />
            </Buttons>
          ) : null}
        </Item>
      ))}
      {problem ? <ProblemText>{problem}</ProblemText> : null}
      {canChange || canPrint ? (
        <Buttons>
          {canChange ? <Button label="Scan to add" icon="barcode-outline" variant="secondary" size="sm" fullWidth={false} onPress={() => setScanning(true)} disabled={busy !== null} /> : null}
          {canChange && query.data !== undefined && !hasOfCode ? <Button label="Make one from the code" variant="secondary" size="sm" fullWidth={false} onPress={() => void run('make', `Barcode ${productCode} added`, () => barcodeFromCode(id))} loading={busy === 'make'} disabled={busy !== null} /> : null}
          {canPrint ? <Button label="Print label" icon="pricetags-outline" variant="secondary" size="sm" fullWidth={false} onPress={() => router.push(`/barcode-print?productId=${id}` as Href)} /> : null}
        </Buttons>
      ) : null}
      <BarcodeScanner visible={isScanning} title={`Scan a barcode of ${productCode}`} onClose={() => setScanning(false)} onScanned={(code) => link(code)} />
    </Section>
  );
}
