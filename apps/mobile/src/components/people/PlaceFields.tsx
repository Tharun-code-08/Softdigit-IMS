import type { FieldOf } from '@/components/forms/field-of';
import { MarkedGroup } from '@/components/kit/Fields';
import { SelectField } from '@/components/SelectField';
import type { SelectOption } from '@/components/SelectSheet';
import { ShopChips } from '@/components/ShopChips';
import { StaleNotice } from '@/components/StaleNotice';
import { Muted, Subtitle } from '@/components/ui';
import { useRoles } from '@/hooks/use-people';
import { homeShopHint, roleHint } from '@/lib/people';

/** The place of somebody in the company, for an invitation and for a change. */
export function PlaceFields({ role, choices, roleNow, shop, shops }: {
  /** Null where it cannot be changed here. */
  role: FieldOf<string> | null;
  choices: SelectOption[];
  /** The role that the person has, or gets. */
  roleNow: string;
  /** Null where there is nothing to choose. */
  shop: FieldOf<string> | null;
  shops: readonly { id: string; shopName: string }[];
}) {
  const { data, isError, refetch } = useRoles();
  const hint = homeShopHint(roleNow);
  return (
    <>
      {role && !data && isError ? <StaleNotice message="Could not load the roles." onRetry={() => void refetch()} /> : null}
      {role ? <SelectField label="Role" required {...role} options={choices} placeholder={data || isError ? 'Choose a role' : 'Loading…'} hint={roleHint(roleNow)} /> : null}
      {shop ? (
        <MarkedGroup error={shop.error}>
          <Subtitle>Home shop *</Subtitle>
          <ShopChips shops={shops} value={shop.value} onChange={shop.onChange} disabled={shop.disabled} />
          {hint ? <Muted>{hint}</Muted> : null}
        </MarkedGroup>
      ) : null}
    </>
  );
}
