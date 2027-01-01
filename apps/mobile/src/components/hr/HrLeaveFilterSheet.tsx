import { useState } from 'react';
import { HrSheet } from '@/components/hr/HrSheet';
import { HrShopFilter } from '@/components/hr/HrShopField';
import { SelectField } from '@/components/SelectField';
import { StaleNotice } from '@/components/StaleNotice';
import { Button } from '@/components/ui';
import { useHrLeaveTypes } from '@/hooks/use-hr-setup';

type Shown = { type?: string; shop?: string };

/** Which leave the list shows: one type, and the people of one shop. Nothing is asked before "Show" is pressed. */
export function HrLeaveFilterSheet({ type: typeNow = '', shop: shopNow = '', onShow, onClose }: Shown & { onShow: (shown: Shown) => void; onClose: () => void }) {
  const types = useHrLeaveTypes();
  const [type, setType] = useState(typeNow);
  const [shop, setShop] = useState(shopNow);
  function show(shown: Shown) {
    onShow(shown);
    onClose();
  }
  return (
    <HrSheet
      title="Filter the leave"
      onClose={onClose}
      footer={
        <>
          <Button label="Clear" variant="ghost" size="sm" fullWidth={false} accessibilityLabel="Clear the filter" onPress={() => show({ type: undefined, shop: undefined })} />
          <Button label="Go back" variant="secondary" size="sm" fullWidth={false} onPress={onClose} />
          <Button label="Show" size="sm" fullWidth={false} onPress={() => show({ type: type || undefined, shop: shop || undefined })} />
        </>
      }
    >
      {/* Also the types in the archive: there can be leave of them. */}
      <SelectField label="Leave type" value={type} onChange={setType} options={[{ value: '', label: 'All types' }, ...(types.data ?? []).map(({ id, name }) => ({ value: id, label: name }))]} />
      {types.isError && !types.data ? <StaleNotice message="Could not load the list of leave types." onRetry={() => void types.refetch()} /> : null}
      <HrShopFilter area="attendance" value={shop} onChange={setShop} />
    </HrSheet>
  );
}
