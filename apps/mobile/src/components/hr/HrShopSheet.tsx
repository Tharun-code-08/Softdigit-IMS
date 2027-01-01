import { useState } from 'react';
import { HrSheet } from '@/components/hr/HrSheet';
import { HrShopFilter } from '@/components/hr/HrShopField';
import { SelectField } from '@/components/SelectField';
import type { SelectOption } from '@/components/SelectSheet';
import { Button } from '@/components/ui';

/** '' is every shop, and the first of the days. */
type Shown = { shop: string; day: string };

/** The shop whose people a list has, and where a page is about several days, which of them it shows. Nothing is asked before "Show" is pressed. */
export function HrShopSheet({ title, start, days, onShow, onClose }: { title: string; start: Shown; days?: SelectOption[]; onShow: (shown: Shown) => void; onClose: () => void }) {
  const [shown, setShown] = useState(start);
  function show(next: Shown) {
    onShow(next);
    onClose();
  }
  return (
    <HrSheet
      title={title}
      onClose={onClose}
      footer={
        <>
          <Button label="Clear" variant="ghost" size="sm" fullWidth={false} accessibilityLabel="Clear the filter" onPress={() => show({ shop: '', day: '' })} />
          <Button label="Go back" variant="secondary" size="sm" fullWidth={false} onPress={onClose} />
          <Button label="Show" size="sm" fullWidth={false} onPress={() => show(shown)} />
        </>
      }
    >
      <HrShopFilter area="attendance" value={shown.shop} onChange={(shop) => setShown((now) => ({ ...now, shop }))} />
      {days ? <SelectField label="Day" value={shown.day} options={days} onChange={(day) => setShown((now) => ({ ...now, day }))} /> : null}
    </HrSheet>
  );
}
