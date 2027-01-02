import { useLocalSearchParams } from 'expo-router';
import { NewPurchaseOrder } from '@/components/forms/NewPurchaseOrder';

/** A new purchase order. `supplierId`: that of the page it was opened from. */
export default function NewPurchaseOrderScreen() {
  const { supplierId } = useLocalSearchParams<{ supplierId?: string }>();
  return <NewPurchaseOrder supplierId={supplierId} />;
}
