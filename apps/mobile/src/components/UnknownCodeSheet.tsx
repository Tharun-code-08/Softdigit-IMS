import { useEffect, useRef, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { confirmAction } from '@/components/ConfirmSheet';
import { Sheet, SheetText } from '@/components/kit/Sheet';
import { QuickProduct } from '@/components/QuickProduct';
import { SearchBar } from '@/components/SearchBar';
import { showToast } from '@/components/Toast';
import { Button, Muted } from '@/components/ui';
import { linkBarcode, reportWrongCode, type ScannedProduct } from '@/hooks/use-barcodes';
import { useReadOnlyPlan } from '@/hooks/use-plan';
import { useProducts, type Product } from '@/hooks/use-products';
import { describeError } from '@/lib/errors';
import { useIsOnline } from '@/lib/network';
import { hasPermission } from '@/lib/permissions';
import { readRecord, saveRecordKey } from '@/lib/save-once';
import type { UnknownBarcodePolicy } from '@/lib/scan-add';
import { quickProductForm, unknownCodeOffer, type ScannedOn } from '@/lib/unknown-code';
import { useAuthStore } from '@/store/authStore';
import { colors, radius, spacing, typography } from '@/theme';

/** How the code came to its product. A new one is not in a count that had begun before. */
export type SolvedBy = 'new' | 'link';
const OFFLINE = 'You’re offline. This works only while connected.';

/**
 * A scanned code that no product has: make the product, link the code to one that is there, or say that the code is wrong. Pages
 * use it through hooks/use-unknown-code.
 */
export function UnknownCodeSheet({ code, policy, shopId, where, onResolved, onClose }: {
  /** As the server reads it: that of the look-up. */
  code: string;
  policy: UnknownBarcodePolicy;
  shopId: string;
  where: ScannedOn;
  onResolved: (product: ScannedProduct, by: SolvedBy) => void;
  onClose: () => void;
}) {
  const user = useAuthStore((state) => state.user);
  const isReadOnly = useReadOnlyPlan();
  const isOnline = useIsOnline();
  const { title, text, canSolve, canAdd, canReport, startsNew } = unknownCodeOffer({ policy, where, canWrite: hasPermission(user, 'product:write'), isReadOnly });
  const [mode, setMode] = useState<'menu' | 'link' | 'new'>(startsNew ? 'new' : 'menu');
  const [isBusy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);

  // A product for this code that got no answer: it is shown as it was sent.
  const held = useRef(canAdd ? saveRecordKey(user?.companyId, user?.id, quickProductForm(code)) : null);
  useEffect(() => {
    let isThere = true;
    if (held.current) void readRecord(AsyncStorage, held.current, Date.now()).then((record) => (record && isThere ? setMode('new') : undefined));
    return () => {
      isThere = false;
    };
  }, []);

  async function report() {
    if (!isOnline) return setProblem(OFFLINE);
    setBusy(true);
    setProblem(null);
    try {
      await reportWrongCode(code, shopId);
      showToast('Noted as a wrong code');
      onClose();
    } catch (error) {
      setProblem(describeError(error).message);
      setBusy(false);
    }
  }

  if (canAdd && mode === 'new') {
    return <QuickProduct code={code} shopId={shopId} where={where} onAdded={(product) => onResolved(product, 'new')} onBack={() => setMode('menu')} onClose={onClose} />;
  }
  if (canSolve && mode === 'link') {
    return <LinkToProduct code={code} shopId={shopId} onLinked={(product) => onResolved(product, 'link')} onBack={() => setMode('menu')} onClose={onClose} />;
  }
  return (
    <Sheet
      title={title}
      subtitle={code}
      busy={isBusy}
      problem={problem ?? undefined}
      onClose={onClose}
      footer={
        <View style={styles.foot}>
          {canSolve ? (
            <>
              {canAdd ? <Button label="New product" icon="add" onPress={() => setMode('new')} disabled={isBusy} /> : null}
              <Button label="Link to a product" icon="link-outline" variant={canAdd ? 'secondary' : 'primary'} onPress={() => setMode('link')} disabled={isBusy} />
            </>
          ) : null}
          {canReport ? <Button label="Wrong code" variant="secondary" onPress={() => void report()} loading={isBusy} /> : null}
          <Button label="Close" variant="ghost" onPress={onClose} disabled={isBusy} />
        </View>
      }
    >
      <SheetText>{text ?? 'No product has this barcode. Add a product for it, link it to one that is there, or say that the code is wrong.'}</SheetText>
    </Sheet>
  );
}

function LinkToProduct({ code, shopId, onLinked, onBack, onClose }: { code: string; shopId: string; onLinked: (product: Product) => void; onBack: () => void; onClose: () => void }) {
  const isOnline = useIsOnline();
  const [search, setSearch] = useState('');
  const query = useProducts({ shopId: shopId || undefined, isActive: true, search: search || undefined, limit: 20, page: 1 });
  // The code, and the stock, belong to one size or colour and not to what groups them.
  const products = (query.data?.items ?? []).filter(({ isTemplate }) => !isTemplate);
  const [linking, setLinking] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);

  async function link(product: Product) {
    if (!isOnline) return setProblem(OFFLINE);
    const isSure = await confirmAction({ title: 'Link this barcode?', message: `Barcode ${code} is added to ${product.description} (${product.productCode}).`, confirmLabel: 'Link', icon: 'barcode-outline' });
    if (!isSure) return;
    setLinking(product.id);
    setProblem(null);
    const end = await linkBarcode(product.id, code);
    if (end.end === 'linked') return onLinked(product);
    setLinking(null);
    setProblem(end.end === 'unknown' ? `We couldn’t tell whether the code was linked. ${end.message}` : end.message);
  }

  return (
    <Sheet title="Link to a product" subtitle={`Barcode ${code}`} busy={linking !== null} problem={problem ?? undefined} onClose={onClose} footer={<View style={styles.foot}><Button label="Back" variant="ghost" onPress={onBack} disabled={linking !== null} /></View>}>
      <SearchBar placeholder="Search products…" onSearch={(typed) => setSearch(typed.trim())} style={styles.search} />
      {products.length === 0 ? <Muted>{query.isError ? `Could not search products. ${describeError(query.error).message}` : query.isFetching ? 'Searching…' : 'No products match.'}</Muted> : null}
      <View>
        {products.map((product) => (
          <Pressable key={product.id} onPress={() => void link(product)} disabled={linking !== null} style={({ pressed }) => [styles.product, pressed && styles.pressed, linking !== null && linking !== product.id && styles.waits]} accessibilityRole="button" accessibilityHint="Links the barcode to this product">
            <Text style={styles.name}>{product.description}</Text>
            <Muted>{linking === product.id ? 'Linking…' : product.productCode}</Muted>
          </Pressable>
        ))}
      </View>
    </Sheet>
  );
}

const styles = StyleSheet.create({
  foot: { flexGrow: 1, flexShrink: 1, flexBasis: '100%', gap: spacing.xs },
  search: { marginBottom: 0 },
  product: { minHeight: 52, justifyContent: 'center', paddingVertical: spacing.sm, borderRadius: radius.sm, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.border },
  pressed: { backgroundColor: colors.pressed },
  waits: { opacity: 0.5 },
  name: { fontSize: typography.size.base, fontWeight: '600', color: colors.text },
});
