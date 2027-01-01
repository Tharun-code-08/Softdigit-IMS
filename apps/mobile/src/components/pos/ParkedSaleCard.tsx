import { useEffect, useState } from 'react';
import { Alert } from 'react-native';
import { router, type Href } from 'expo-router';
import { HeldSaleSummary } from '@/components/pos/HeldSaleSummary';
import { Button, Card, Muted } from '@/components/ui';
import { postSale, useRefreshAfterSale, type CompletedSale, type HeldSale } from '@/hooks/use-pos';
import { useSaveOnce } from '@/hooks/use-save-once';
import { savedRoute } from '@/lib/save-once';

type Props = {
  form: string;
  onGone: () => void;
  /** Puts the sale back in the till's cart, under `key` (none: a new one); false when it could not. */
  onPutBack: (sale: HeldSale, key: string | undefined) => Promise<boolean>;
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
        <Muted>That sale was saved. It was not charged twice.</Muted>
        {held ? <HeldSaleSummary sale={held} /> : null}
        <Button label="Open the bill" variant="secondary" size="sm" onPress={() => router.push(`/invoices/${sold}` as Href)} />
        <Button label="Done" variant="ghost" size="sm" onPress={onGone} />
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
    if (!(await onPutBack(unknown.body, used ? undefined : save.key))) return;
    await save.startNew();
    onGone();
  }

  function remove() {
    const words = unknown?.refused
      ? 'It was not sold. Removing it forgets the cart and the payment noted on this phone.'
      : 'It may have gone through. Removing it only forgets it on this phone, so look in Bills first.';
    Alert.alert('Remove this sale from the list?', words, [
      { text: 'Keep it', style: 'cancel' },
      { text: 'Remove', style: 'destructive', onPress: () => void save.startNew().then(onGone) },
    ]);
  }

  return (
    <Card>
      <HeldSaleSummary sale={unknown.body} />
      {unknown.refused ? <Muted>{`Not sold, and nothing was recorded. ${unknown.refused}`}</Muted> : null}
      {used ? <Muted>A different sale was already saved from this one. Look in Bills before selling it again.</Muted> : null}
      {unknown.note ? <Muted>{unknown.note}</Muted> : null}
      {route ? <Button label="Open that bill" size="sm" onPress={() => router.push(route as Href)} disabled={busy} /> : null}
      {unknown.canResend ? <Button label="Charge again" size="sm" onPress={() => void save.resend()} loading={busy} disabled={busy} /> : null}
      <Button label="Check" variant="secondary" size="sm" onPress={() => void save.check()} disabled={busy} />
      {unknown.refused || used ? <Button label="Put back in the cart" variant="secondary" size="sm" onPress={() => void putBack()} disabled={busy} /> : null}
      <Button label="Remove from this list" variant="ghost" size="sm" onPress={remove} disabled={busy} />
    </Card>
  );
}
