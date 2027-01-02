import { useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { BarcodeScanner } from '@/components/BarcodeScanner';
import { SearchBar } from '@/components/SearchBar';
import { IconButton } from '@/components/ui';
import { lookupBarcode, type ScannedProduct } from '@/hooks/use-barcodes';
import { useUnknownCode } from '@/hooks/use-unknown-code';
import { getApiErrorMessage } from '@/lib/api-error';
import { spacing } from '@/theme';

/** The search over a list of products, with the scanner beside it. A code that no product has can be given to one. */
export function ProductSearch({ search = '', placeholder, shopId, newIn = '', onSearch, onFound }: {
  search?: string;
  placeholder: string;
  /** The shop that the scan is written down for. */
  shopId: string;
  /** The shop of a product that is made new for a code. '' asks for it. */
  newIn?: string;
  onSearch: (search: string) => void;
  /** With the product of a code, also of one that was just given to it. The scanner is closed by then. */
  onFound: (product: ScannedProduct) => void;
}) {
  const [isScanning, setScanning] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const unknown = useUnknownCode({ shopId: newIn, where: 'products', onResolved: onFound });

  async function onScanned(code: string): Promise<boolean> {
    setProblem(null);
    try {
      const result = await lookupBarcode(code, shopId || undefined);
      setScanning(false);
      if (result.found) onFound(result.product);
      else unknown.offer(result.barcode, result.policy ?? 'ASK');
      return true;
    } catch (error) {
      setProblem(getApiErrorMessage(error, 'Could not look up the barcode.'));
      return false;
    }
  }

  return (
    <View style={styles.row}>
      <SearchBar initial={search} placeholder={placeholder} onSearch={(typed) => onSearch(typed.trim())} style={styles.search} />
      <IconButton icon="barcode-outline" accessibilityLabel="Scan a barcode to open a product" onPress={() => { setProblem(null); setScanning(true); }} />
      <BarcodeScanner visible={isScanning} title="Scan a product" onClose={() => setScanning(false)} onScanned={onScanned} statusMessage={problem} statusTone="error" />
      {unknown.sheet}
    </View>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm, marginBottom: spacing.md },
  search: { flex: 1, marginBottom: 0 },
});
