import { useEffect, useState } from 'react';
import { router, type Href } from 'expo-router';
import { confirmAction } from '@/components/ConfirmSheet';
import { HeldSaleSummary } from '@/components/pos/HeldSaleSummary';
import { Button, Card, Muted } from '@/components/ui';
import { postSale, useRefreshAfterSale, type CompletedSale, type HeldSale } from '@/hooks/use-pos';
import { useSaveOnce } from '@/hooks/use-save-once';
import { savedRoute } from '@/lib/save-once';
import { HELD_SALE_WORDS } from '@/lib/till-words';

type Props = {
  form: string;
  onGone: () => void;
  /** Puts the sale back in the till's cart, under `key` (none: a new one). Answers why it could not, or null. */
  onPutBack: (sale: HeldSale, key: string | undefined) => Promise<string | null>;
};

/**
 * One unconfirmed sale that was set aside. It is asked about when the till opens; until the server
 * holds it, it can be charged again with the same key. A sale the server refuses stays here until it
 * is put back in the cart or removed: the money may already have changed hands.
 */
export function ParkedSaleCard({ form, onGone, onPutBack }: Props) {
  const refresh = useRefreshAfterSale();
  const [sold, setSold] = useState<string | null>(null);
  const [held, setHeld] = useState<HeldSale | null>(null);
  const [notPutBack, setNotPutBack] = useState<string | null>(null);
  const save = useSaveOnce<HeldSale, CompletedSale>({
    form,
    quiet: true,
    keepRefused: true,
    send: (sale, key) => postSale(sale.request, key),
    onSaved: (saved) => {
      refresh();
      setSold(saved.via === 'send' ? saved.result.invoice.id : saved.id);
    },
  });

  useEffect(() => {
    if (save.unknown) setHeld(save.unknown.body);
  }, [save.unknown]);

  if (sold) {
    return (
      <Card>
        <Muted>{HELD_SALE_WORDS.wasSaved}</Muted>
        {held ? <HeldSaleSummary sale={held} /> : null}
        <Button label={HELD_SALE_WORDS.openBill} variant="secondary" size="sm" onPress={() => router.push(`/invoices/${sold}` as Href)} />
        <Button label={HELD_SALE_WORDS.done} variant="ghost" size="sm" onPress={onGone} />
      </Card>
    );
  }
  const { unknown, busy } = save;
  if (!unknown) return null;
  // The server holds another sale under this key: what is shown here was never saved.
  const used = unknown.why === 'key-used';
  const route = unknown.found ? savedRoute(unknown.found.kind, unknown.found.id) : null;

  async function putBack() {
    if (!unknown) return;
    const problem = await onPutBack(unknown.body, used ? undefined : save.key);
    setNotPutBack(problem);
    if (problem) return;
    await save.startNew();
    onGone();
  }

  async function remove() {
    const message = unknown?.refused ? HELD_SALE_WORDS.removeNotSold : HELD_SALE_WORDS.removeMaybeSold;
    if (!(await confirmAction({ title: HELD_SALE_WORDS.removeTitle, message, confirmLabel: HELD_SALE_WORDS.removeYes, cancelLabel: HELD_SALE_WORDS.removeNo, tone: 'danger' }))) return;
    await save.startNew();
    onGone();
  }

  return (
    <Card>
      <HeldSaleSummary sale={unknown.body} />
      {unknown.refused ? <Muted>{HELD_SALE_WORDS.refused(unknown.refused)}</Muted> : null}
      {used ? <Muted>{HELD_SALE_WORDS.otherSavedAside}</Muted> : null}
      {unknown.note ? <Muted>{unknown.note}</Muted> : null}
      {route ? <Button label={HELD_SALE_WORDS.openThatBill} size="sm" onPress={() => router.push(route as Href)} disabled={busy} /> : null}
      {unknown.canResend ? <Button label={HELD_SALE_WORDS.chargeAgain} size="sm" onPress={() => void save.resend()} loading={busy} disabled={busy} /> : null}
      <Button label={HELD_SALE_WORDS.check} variant="secondary" size="sm" onPress={() => void save.check()} disabled={busy} />
      {notPutBack ? <Muted>{notPutBack}</Muted> : null}
      {unknown.refused || used ? <Button label={HELD_SALE_WORDS.putBack} variant="secondary" size="sm" onPress={() => void putBack()} disabled={busy} /> : null}
      <Button label={HELD_SALE_WORDS.remove} variant="ghost" size="sm" onPress={() => void remove()} disabled={busy} />
    </Card>
  );
}
