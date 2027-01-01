import { useMemo } from 'react';
import { useGstRates } from '@/hooks/use-catalogue';
import { useCompanyFields } from '@/hooks/use-company-fields';
import { useSerialsOn } from '@/hooks/use-serials';
import { useServerCan } from '@/hooks/use-server-can';
import type { ProductRules } from '@/lib/product-form';

/** What decides about the form of a product besides what is typed (lib/product-form). */
export function useProductRules(): ProductRules {
  const rates = useGstRates();
  const company = useCompanyFields('products');
  const makesCode = useServerCan('product-code');
  const hasSerials = useSerialsOn();
  return useMemo(() => ({ rates, company, makesCode, hasSerials }), [rates, company, makesCode, hasSerials]);
}
