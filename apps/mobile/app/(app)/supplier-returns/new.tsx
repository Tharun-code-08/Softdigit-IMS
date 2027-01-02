import { useEffect, type ReactNode } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useLocalSearchParams, type Href } from 'expo-router';
import { FormSection } from '@/components/FormSection';
import { DayField, MarkedGroup, TextField } from '@/components/kit/Fields';
import { FormPage } from '@/components/kit/FormPage';
import { PostedReceiptPicker } from '@/components/PostedReceiptPicker';
import { ProblemText } from '@/components/ProblemText';
import { SaveFooter } from '@/components/SaveFooter';
import { SelectField } from '@/components/SelectField';
import { SerialLineButton } from '@/components/SerialLineButton';
import { Button, Card, EmptyState, Input, Muted, Screen } from '@/components/ui';
import { useCreateForm } from '@/hooks/use-create-form';
import { useGoodsReceipt } from '@/hooks/use-goods-receipts';
import { useSerialsOn } from '@/hooks/use-serials';
import { useListShop, useShopScope } from '@/hooks/use-shop-scope';
import { postSupplierReturnDraft, useRefreshSupplierReturns, type SupplierReturn, type SupplierReturnBody } from '@/hooks/use-supplier-returns';
import { formatDate } from '@/lib/format';
import { companyToday } from '@/lib/kit/clock';
import { useIsOnline } from '@/lib/network';
import { hasPermission } from '@/lib/permissions';
import { emptyReturn, isEmptyReturn, linesOfReceipt, REASONS, returnBody, returnProblems, type ReturnForm, type ReturnLine } from '@/lib/supplier-return';
import { useAuthStore } from '@/store/authStore';
import { colors, spacing, typography } from '@/theme';

/** What the form can mark in a line, as it finds it itself: the server counts only the lines that are sent. */
const LINE_MARKS = ['returnQty', 'serialNumbers'];

/**
 * New supplier return, laid out as on the web: the posted goods receipt, the day, the supplier's reference, who gets a
 * copy of the email, and remarks, then the receipt's lines to pick, each with how many came, how many go back and why, and the serials of a
 * serial-numbered product. A saved return then gets photos and is sent to the supplier.
 */
export default function NewSupplierReturnScreen() {
  const user = useAuthStore((s) => s.user);
  const params = useLocalSearchParams<{ grId?: string }>();
  const isOnline = useIsOnline();
  const serialsOn = useSerialsOn();
  const { shops } = useShopScope();
  const ofShop = useListShop();
  const refreshReturns = useRefreshSupplierReturns();
  const today = companyToday();

  const form = useCreateForm<ReturnForm, SupplierReturnBody, SupplierReturn>({
    // One name whatever the receipt, so that an unfinished return is found however this page is opened.
    form: 'supplier-return-new',
    start: () => emptyReturn(params.grId ?? '', companyToday()),
    isEmpty: isEmptyReturn,
    send: postSupplierReturnDraft,
    route: (id) => `/supplier-returns/${id}` as Href,
    what: 'return',
    saved: (one) => `${one ? `Return ${one.returnNumber}` : 'Return'} saved: add photos, then send it`,
    onSaved: refreshReturns,
    names: { goodsReceiptId: 'grId' },
    lines: { lines: LINE_MARKS },
  });
  const { grId, lines } = form.values;
  const receipt = useGoodsReceipt(grId);
  const gr = receipt.data;

  // The lines of the chosen receipt. Those of a draft or of an unfinished save are there already.
  const { isReady, locked, fillOver } = form;
  const isWithoutLines = lines.length === 0;
  useEffect(() => {
    if (isReady && !locked && gr && gr.id === grId && isWithoutLines) fillOver({ lines: linesOfReceipt(gr.items) });
  }, [isReady, locked, gr, grId, isWithoutLines, fillOver]);

  if (!hasPermission(user, 'shop:write')) {
    return (
      <Screen>
        <EmptyState icon="lock-closed-outline" message="Your role can’t return goods to suppliers." />
      </Screen>
    );
  }

  const choose = (id: string) => form.set({ grId: id, lines: [] });
  const update = (grItemId: string, more: Partial<ReturnLine>) => form.set(({ lines: now }) => ({ lines: now.map((line) => (line.grItemId === grItemId ? { ...line, ...more } : line)) }));
  const marks = form.lineErrors('lines');

  return (
    <FormPage
      form={form}
      hidesKeyboard
      foot={
        <SaveFooter
          {...form.foot}
          label="Save draft"
          onSave={() => void form.submit(returnBody(form.values, { serialsOn }), returnProblems(form.values, { today, serialsOn }))}
          reason={isOnline ? null : 'You’re offline. The return is kept on this phone until you’re connected.'}
        />
      }
    >
      <FormSection title="Return details">
        <MarkedGroup error={form.field('grId').error}>
          {grId ? (
            <Card>
              <Text style={styles.strong}>{gr?.grNumber ?? 'Goods receipt'}</Text>
              {gr ? <Muted>{[gr.supplierName, formatDate(gr.grDate), shops.length > 1 ? gr.shop?.shopName : null].filter(Boolean).join(' · ')}</Muted> : null}
              {receipt.isLoading ? <Muted>Loading the receipt…</Muted> : null}
              {receipt.isError && !gr ? (
                <>
                  <ProblemText>Could not load the goods receipt.</ProblemText>
                  <Button label="Try again" variant="secondary" size="sm" onPress={() => void receipt.refetch()} />
                </>
              ) : null}
              {locked ? null : <Button label="Change goods receipt" variant="secondary" size="sm" onPress={() => choose('')} />}
            </Card>
          ) : locked ? null : (
            <>
              <Muted>{`Choose the goods receipt they came with${ofShop.shown ? `, of ${ofShop.shown}` : ''}.`}</Muted>
              <PostedReceiptPicker shopId={ofShop.shopId || undefined} showsShop={shops.length > 1} onPick={choose} />
            </>
          )}
        </MarkedGroup>
        <DayField label="Return date" max={today} {...form.field('returnDate')} />
        <TextField label="Supplier’s reference" placeholder="Optional" {...form.field('supplierRef')} />
        <TextField label="Send a copy to (email)" placeholder="buyer@company.com" keyboardType="email-address" autoCapitalize="none" autoCorrect={false} {...form.field('internalCcEmail')} />
        <TextField label="Remarks" placeholder="Optional notes" multiline maxLength={500} {...form.field('remarks')} />
      </FormSection>

      <FormSection title="Items" hint={grId ? 'Tick what goes back.' : 'Choose a goods receipt to see its items.'}>
        <MarkedGroup error={form.field('lines').error}>
          {lines.map((line, index) => (
            <ReturnLineCard
              key={line.grItemId}
              line={line}
              wrong={marks(index)}
              editable={!locked}
              serials={
                serialsOn && line.serialised && Number(line.quantity) > 0 ? (
                  <SerialLineButton
                    label={line.label}
                    quantity={line.quantity}
                    mode="out"
                    productId={gr?.items.find((item) => item.id === line.grItemId)?.productId ?? ''}
                    shopId={gr?.shopId}
                    value={line.serials ?? []}
                    disabled={locked}
                    onChange={(serials) => update(line.grItemId, { serials })}
                  />
                ) : null
              }
              onChange={(more) => update(line.grItemId, more)}
            />
          ))}
        </MarkedGroup>
      </FormSection>
    </FormPage>
  );
}

/** One line of the receipt: a tap picks it, and then it asks how many go back and why. */
function ReturnLineCard({ line: { label, received, uom, enabled, quantity, reason }, wrong, editable, serials, onChange }: {
  line: ReturnLine;
  wrong: Record<string, string>;
  editable: boolean;
  serials: ReactNode;
  onChange: (more: Partial<ReturnLine>) => void;
}) {
  return (
    <Card>
      <Pressable onPress={() => onChange({ enabled: !enabled })} disabled={!editable} style={styles.pick} accessibilityRole="checkbox" accessibilityState={{ checked: enabled, disabled: !editable }} accessibilityLabel={`${label}, ${received}${uom ? ` ${uom}` : ''} received`}>
        <Ionicons name={enabled ? 'checkbox' : 'square-outline'} size={24} color={enabled ? colors.primary : colors.muted} />
        <View style={styles.pickText}>
          <Text style={styles.strong}>{label}</Text>
          <Muted>{`Received: ${received}${uom ? ` ${uom}` : ''}`}</Muted>
        </View>
      </Pressable>
      {enabled ? (
        <>
          <Input label="Return quantity" keyboardType="decimal-pad" value={quantity} placeholder="0" editable={editable} error={wrong.returnQty} onChangeText={(text) => onChange({ quantity: text })} accessibilityLabel={`Return quantity of ${label}`} />
          <SelectField label="Reason" value={reason} options={REASONS} disabled={!editable} onChange={(value) => onChange({ reason: value as ReturnLine['reason'] })} />
          <MarkedGroup error={wrong.serialNumbers}>{serials}</MarkedGroup>
        </>
      ) : null}
    </Card>
  );
}

const styles = StyleSheet.create({
  pick: { flexDirection: 'row', alignItems: 'center', gap: spacing.md, minHeight: 48 },
  pickText: { flex: 1 },
  strong: { fontSize: typography.size.base, fontWeight: typography.weight.semibold as '600', color: colors.text },
});
