import { router, useLocalSearchParams } from 'expo-router';
import { readAddress, type AddressRules } from '@/lib/kit/address';

/**
 * The search and the filters of a list, which stand in the address as on the website: so a link can open a part, and going
 * back from a record leads to the same list. `views`: what is no filter, such as a tab or a month, and stays when everything is
 * shown.
 *
 *   const { asked, change, isFiltered, showAll } = useListAddress({ search: 'search', status: ['DRAFT', 'CONFIRMED'], shop: ID });
 */
export function useListAddress<const R extends AddressRules>(rules: R, views: readonly (keyof R & string)[] = []) {
  const asked = readAddress(useLocalSearchParams(), rules);
  const kept: readonly string[] = views;
  const filters = Object.keys(rules).filter((name) => !kept.includes(name));
  /** An empty value takes a filter out. */
  const change = (next: { [K in keyof R]?: string }) => router.setParams(Object.fromEntries(Object.entries(next).map(([name, value]) => [name, value || undefined])));
  return {
    asked,
    change,
    isFiltered: filters.some((name) => name in asked),
    showAll: () => router.setParams(Object.fromEntries(filters.map((name) => [name, undefined]))),
  };
}
