import { StyleSheet, View } from 'react-native';
import { useLocalSearchParams, type Href } from 'expo-router';
import { ReadGate } from '@/components/forms/EditGate';
import { MarkedGroup, TextField } from '@/components/kit/Fields';
import { FormPage } from '@/components/kit/FormPage';
import { Section, Words } from '@/components/kit/Parts';
import { PermissionGate } from '@/components/PermissionGate';
import { SaveFooter } from '@/components/SaveFooter';
import { SerialLineButton } from '@/components/SerialLineButton';
import { EmptyState, Screen, Subtitle } from '@/components/ui';
import { useActions } from '@/hooks/use-actions';
import { useCreateForm } from '@/hooks/use-create-form';
import { postDeliveryNote, useRefreshDeliveryNotes, type DeliveryNote } from '@/hooks/use-delivery-notes';
import { useInsteadOfForm } from '@/hooks/use-instead-of-form';
import { useSalesOrder, type SalesOrder, type SalesOrderItem } from '@/hooks/use-sales-orders';
import { useSerialsOn } from '@/hooks/use-serials';
import { useShopScope } from '@/hooks/use-shop-scope';
import { deliveryIsOver, deliveryItems, deliveryProblems, emptyDelivery, isEmptyDelivery, keptDeliveryForm, leftToShip, quantityOf, type DeliveryForm, type KeptDelivery, type OrderLineLeft } from '@/lib/delivery-lines';
import { isOffered } from '@/lib/kit/actions';
import { SALES_ORDER_ACTIONS } from '@/lib/kit/actions/sales-order';
import { useIsOnline } from '@/lib/network';
import { spacing } from '@/theme';

const nameOf = ({ product }: SalesOrderItem) => product?.description ?? 'Line';

/** Deliver from a confirmed order: the quantity of each line to send, what is left or less. It is saved once, as a draft note to pick and then post. */
export default function DeliverScreen() {
  const { orderId = '' } = useLocalSearchParams<{ orderId?: string }>();
  const query = useSalesOrder(orderId, { isAnew: true });
  if (!orderId) return <Screen><EmptyState icon="cube-outline" message="Open a confirmed sales order and deliver it from there." /></Screen>;
  return (
    <PermissionGate permission="shop:write">
      <ReadGate query={query} about="this sales order">{(order) => <Deliver order={order} />}</ReadGate>
    </PermissionGate>
  );
}

function Deliver({ order }: { order: SalesOrder }) {
  const can = useActions(SALES_ORDER_ACTIONS, order);
  const serialsOn = useSerialsOn();
  const isOnline = useIsOnline();
  const { shops } = useShopScope();
  const refreshNotes = useRefreshDeliveryNotes();
  const form = useCreateForm<DeliveryForm, KeptDelivery, DeliveryNote>({
    form: `delivery-note:${order.id}`,
    start: emptyDelivery,
    isEmpty: isEmptyDelivery,
    send: postDeliveryNote,
    shownFrom: keptDeliveryForm,
    route: (id) => `/delivery-notes/${id}` as Href,
    what: 'delivery',
    saved: (note) => `${note ? `Delivery note ${note.dnNumber}` : 'Delivery note'} saved. Pick the goods, then post it.`,
    onSaved: refreshNotes,
  });
  const instead = useInsteadOfForm(form, { over: deliveryIsOver(order), isOffered: isOffered(can, 'deliver'), notHere: 'Delivery notes can’t be made here.' });
  const { typed, serials } = form.values;
  const rows = order.items.map((item) => ({
    item,
    line: { id: item.id, label: nameOf(item), ordered: item.quantity, shipped: item.shippedQty ?? 0, serialised: serialsOn && Boolean(item.product?.isSerialised) } satisfies OrderLineLeft,
  }));
  const lines = rows.map(({ line }) => line);
  const errors = { typed: form.groupErrors('typed'), serials: form.groupErrors('serials') };

  if (instead) return <Screen><EmptyState icon="lock-closed-outline" message={instead} /></Screen>;

  return (
    <FormPage
      form={form}
      foot={
        <SaveFooter
          {...form.foot}
          label="Save delivery note"
          reason={isOnline ? null : 'You’re offline. The delivery is kept on this phone until you’re connected.'}
          onSave={() => void form.submit({ salesOrderId: order.id, items: deliveryItems(lines, form.values) }, deliveryProblems(lines, form.values))}
        />
      }
    >
      <Section title={order.soNumber}>
        <Words tone="muted">{[order.customer?.customerName ?? 'Customer', shops.length > 1 ? order.shop?.shopName : null].filter(Boolean).join(' · ')}</Words>
      </Section>
      <Subtitle>What to deliver</Subtitle>
      <View style={styles.lines}>
        {rows.map(({ item, line }) => {
          const left = leftToShip(line);
          const quantity = quantityOf(line, form.values);
          return (
            <Section key={item.id} title={line.label}>
              <Words tone="muted">{[item.product?.productCode, `Ordered ${line.ordered}`, `delivered ${line.shipped}`, `left ${left}`].filter(Boolean).join(' · ')}</Words>
              {left > 0 ? (
                <TextField
                  label="Deliver now"
                  accessibilityLabel={`Deliver now, ${line.label}`}
                  value={quantity}
                  onChange={(value) => form.set({ typed: { ...typed, [line.id]: value } })}
                  keyboardType="decimal-pad"
                  error={errors.typed[line.id]}
                  disabled={form.locked}
                />
              ) : <Words tone="muted">All delivered.</Words>}
              {left > 0 && line.serialised ? (
                <MarkedGroup error={errors.serials[line.id]}>
                  <SerialLineButton
                    label={line.label}
                    quantity={quantity}
                    mode="out"
                    productId={item.productId}
                    shopId={order.shopId}
                    value={serials[line.id] ?? []}
                    disabled={form.locked}
                    onChange={(named) => form.set({ serials: { ...serials, [line.id]: named } })}
                  />
                </MarkedGroup>
              ) : null}
            </Section>
          );
        })}
      </View>
    </FormPage>
  );
}

const styles = StyleSheet.create({ lines: { gap: spacing.md } });
