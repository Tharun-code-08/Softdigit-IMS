import { useRef, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { router, type Href } from 'expo-router';
import { useQueryClient } from '@tanstack/react-query';
import { MarkedGroup, StateField, TextField } from '@/components/kit/Fields';
import { FormSheet } from '@/components/kit/FormSheet';
import { Panel } from '@/components/kit/Panel';
import { SheetText } from '@/components/kit/Sheet';
import { SaveFooter } from '@/components/SaveFooter';
import { ShopChips } from '@/components/ShopChips';
import { showToast } from '@/components/Toast';
import { Button } from '@/components/ui';
import { useCreateForm } from '@/hooks/use-create-form';
import { postCustomer } from '@/hooks/use-save-customer';
import { postSupplier } from '@/hooks/use-save-supplier';
import { useShopScope } from '@/hooks/use-shop-scope';
import { useSoleShop } from '@/hooks/use-shops';
import { duplicateRecordId } from '@/lib/customer-form';
import { useIsOnline } from '@/lib/network';
import { customerKeys, supplierKeys } from '@/lib/query-keys';
import { asksForMore, quickBody, quickProblems, startOf, type QuickParty as Party } from '@/lib/quick-party';
import { spacing } from '@/theme';

const KINDS = {
  customer: { title: 'New customer', added: 'Customer added', keys: customerKeys.all, full: '/customers/edit', name: 'customerName' },
  supplier: { title: 'New supplier', added: 'Supplier added', keys: supplierKeys.all, full: '/suppliers/edit', name: 'supplierName' },
} as const;
export type PartyKind = keyof typeof KINDS;

/**
 * "Add new" from inside a form: the few things that a document needs of a customer or a supplier. It is saved once, by a key of
 * its own, and then chosen in the form. One who is there already can be chosen instead, and a company that asks for more is led to
 * the full form.
 */
export function QuickParty<T>({ kind, typed, shopId, read, onAdded, onClose }: {
  kind: PartyKind;
  /** What was searched for: it becomes the name. */
  typed: string;
  /** The shop of the document. */
  shopId: string;
  read: (id: string) => Promise<T>;
  onAdded: (party: T) => void;
  onClose: () => void;
}) {
  const { title, added, keys, full, name } = KINDS[kind];
  const isCustomer = kind === 'customer';
  const scope = useShopScope();
  const queryClient = useQueryClient();
  const isOnline = useIsOnline();
  /** Who a refused one turned out to be. */
  const [twin, setTwin] = useState<string | null>(null);
  const [isReading, setReading] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  const isSent = useRef(false);

  async function choose(id: string): Promise<void> {
    setReading(true);
    try {
      onAdded(await read(id));
    } catch {
      showToast(`Look for this ${kind} in the search.`, 'info');
    }
    onClose();
  }

  const form = useCreateForm<Party, Record<string, string | null>, { id: string }>({
    form: `${kind}-quick`,
    keepsDraft: false,
    start: () => startOf(typed, shopId || scope.shopId),
    send: async (body, key) => {
      setTwin(null);
      try {
        return await (isCustomer ? postCustomer(body, key) : postSupplier(body, key));
      } catch (error) {
        setTwin(duplicateRecordId(error));
        throw error;
      }
    },
    what: kind,
    saved: () => added,
    onSaved: async (id) => {
      void queryClient.invalidateQueries({ queryKey: keys });
      if (isSent.current) await choose(id);
      // The end of an earlier visit: it is not the one that is wanted now.
      else setNote(`The ${kind} you added last time is saved. Look for them in the search.`);
    },
    names: { [name]: 'name' },
  });
  useSoleShop(isCustomer ? scope.shops : [], form.values.shopId, (only) => form.fillOver({ shopId: only }));

  async function save() {
    const wrong = quickProblems(form.values, isCustomer);
    if (Object.keys(wrong).length > 0) return form.mark(wrong);
    isSent.current = true;
    await form.submit(quickBody(kind, form.values));
  }

  function openFullForm() {
    const { shopId: shop, ...given } = quickBody(kind, form.values);
    onClose();
    router.push({ pathname: full, params: { ...given, ...(shop ? { shopId: shop } : {}) } } as unknown as Href);
  }

  const needsMore = asksForMore(form.save.refusal?.code);
  return (
    <FormSheet
      title={title}
      form={form}
      endIsNew={note ?? false}
      onClose={onClose}
      foot={
        <View style={styles.foot}>
          {needsMore ? (
            <Panel title="Your company asks for more here" text={`Fill in the rest of this ${kind} in the full form. What you typed goes along.`}>
              <Button label="Open the full form" variant="secondary" onPress={openFullForm} />
            </Panel>
          ) : null}
          <SaveFooter {...form.foot} label={`Add ${kind}`} onSave={() => void save()} reason={isOnline ? null : 'You’re offline. This works only while connected.'} disabled={isReading} />
          {twin && form.save.refusal ? <Button label={`Use this ${kind}`} icon="checkmark" variant="secondary" onPress={() => void choose(twin)} loading={isReading} /> : null}
          <Button label="Cancel" variant="ghost" onPress={() => void form.close(onClose)} disabled={form.sending || isReading} />
        </View>
      }
    >
      {isCustomer && (scope.shops.length > 1 || form.field('shopId').error) ? (
        <MarkedGroup error={form.field('shopId').error}>
          <ShopChips shops={scope.shops} value={form.values.shopId} onChange={form.field('shopId').onChange} disabled={form.locked} />
        </MarkedGroup>
      ) : null}
      <TextField label="Name *" {...form.field('name')} autoCapitalize="words" maxLength={150} />
      <TextField label="Mobile number" {...form.field('phone')} keyboardType="phone-pad" maxLength={20} />
      <TextField label="GSTIN" {...form.field('taxId')} autoCapitalize="characters" maxLength={15} hint="For a registered business. It decides CGST + SGST or IGST." />
      <StateField {...form.field('state')} hint="Without a GSTIN the state decides the GST." />
      {note ? <SheetText tone="info">{note}</SheetText> : null}
    </FormSheet>
  );
}

const styles = StyleSheet.create({ foot: { gap: spacing.xs } });
