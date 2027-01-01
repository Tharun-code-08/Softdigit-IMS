import { SelectField } from '@/components/SelectField';
import type { SelectOption } from '@/components/SelectSheet';
import { StaleNotice } from '@/components/StaleNotice';
import { useEmployeeShops, useHrShops } from '@/hooks/use-hr-setup';
import { NO_SHOP, type ShopRef } from '@/lib/hr/shop-types';

type Props = {
  /**
   * Which list: 'attendance' for the pages of attendance, leave and the roster, which a company without attendance does not
   * have, and 'employees' for staff records, the reports made of them, and everything else.
   */
  area: 'attendance' | 'employees';
  label?: string;
  /** '' is the first choice. */
  value: string;
  onChange: (shopId: string) => void;
  hint?: string;
  error?: string;
  disabled?: boolean;
};

const optionsOf = (shops: readonly ShopRef[] | undefined): SelectOption[] => (shops ?? []).map(({ id, name }) => ({ value: id, label: name }));

/** A filter: every shop, one of them, or the people without one (NO_SHOP). '' is every shop, so that it can go out of the address. */
export const HrShopFilter = (props: Props) => <Shops {...props} first={[{ value: '', label: 'All shops' }]} last={[{ value: NO_SHOP, label: 'No shop' }]} />;

/**
 * The shop of a form. `none`: the words for no shop, when there can be none. `current`: the one the record has, which stays in
 * the list when it has been switched off since.
 */
export const HrShopField = ({ none, current, ...props }: Props & { none?: string; current?: ShopRef | null }) => <Shops {...props} first={none ? [{ value: '', label: none }] : []} last={optionsOf(current ? [current] : [])} />;

function Shops({ area, label = 'Shop', first, last, value, ...field }: Props & { first: SelectOption[]; last: SelectOption[] }) {
  const ofAttendance = useHrShops(area === 'attendance');
  const ofEmployees = useEmployeeShops(area === 'employees');
  const shops = area === 'attendance' ? ofAttendance : ofEmployees;
  const listed = optionsOf(shops.data);
  return (
    <>
      <SelectField label={label} value={value} placeholder={shops.data ? 'Choose a shop' : 'Loading…'} options={[...first, ...listed, ...last.filter((option) => !listed.some((one) => one.value === option.value))]} {...field} />
      {shops.isError && !shops.data ? <StaleNotice message="Could not load the list of shops." onRetry={() => void shops.refetch()} /> : null}
    </>
  );
}
