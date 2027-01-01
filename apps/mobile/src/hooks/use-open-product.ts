import { useCallback } from 'react';
import { router, type Href } from 'expo-router';
import { useActionContext } from '@/hooks/use-actions';

/** The button that opens the page of a product, for a row about it. Undefined for somebody who may not see products. */
export function useOpenProduct() {
  const { can, usable } = useActionContext();
  const isShown = can('product:read') && usable('products');
  return useCallback((productId: string) => (isShown && productId ? { label: 'Open the product', onPress: () => router.push(`/products/${productId}` as Href) } : undefined), [isShown]);
}
