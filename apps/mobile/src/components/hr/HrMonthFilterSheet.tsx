import { useState } from 'react';
import { HrPersonField } from '@/components/hr/HrPeople';
import { HrSheet, HrSheetText } from '@/components/hr/HrSheet';
import { HrShopFilter } from '@/components/hr/HrShopField';
import { Button } from '@/components/ui';
import type { PersonRef } from '@/lib/hr/people';

type Shown = { shop?: string; person?: PersonRef };

/** Whose month is shown: everybody's, that of one shop, or that of one person. Nothing is asked before "Show" is pressed. */
export function HrMonthFilterSheet({ shop: startShop = '', person: startPerson = null, onShow, onClose }: { shop?: string; person?: PersonRef | null; onShow: (shown: Shown) => void; onClose: () => void }) {
  const [shop, setShop] = useState(startShop);
  const [person, setPerson] = useState<PersonRef | null>(startPerson);
  function show(shown: Shown) {
    onShow(shown);
    onClose();
  }
  return (
    <HrSheet
      title="Filter the month"
      onClose={onClose}
      footer={
        <>
          <Button label="Clear" variant="ghost" size="sm" fullWidth={false} accessibilityLabel="Clear the filter" onPress={() => show({})} />
          <Button label="Go back" variant="secondary" size="sm" fullWidth={false} onPress={onClose} />
          <Button label="Show" size="sm" fullWidth={false} onPress={() => show(person ? { person } : { shop: shop || undefined })} />
        </>
      }
    >
      {/* Also somebody who has left: their last days may still be corrected. */}
      <HrPersonField label="Person" none="Everybody" state="all" value={person} onChange={setPerson} />
      {person ? <HrSheetText>Shows the whole month of this person, whatever their shop is.</HrSheetText> : <HrShopFilter area="attendance" value={shop} onChange={setShop} />}
    </HrSheet>
  );
}
