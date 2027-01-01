import { useMobileConfig } from '@/hooks/use-mobile-config';

/**
 * Fields an administrator has hidden for a module in the tenant configuration.
 * Returns a predicate: `shows('phone')` is false when that field is hidden.
 */
export function useFieldVisibility(module: string): (field: string) => boolean {
  const config = useMobileConfig();
  const hidden = config.data?.modules[module]?.config.hiddenFields;
  const set = new Set(Array.isArray(hidden) ? (hidden as string[]) : []);
  return (field: string) => !set.has(field);
}
