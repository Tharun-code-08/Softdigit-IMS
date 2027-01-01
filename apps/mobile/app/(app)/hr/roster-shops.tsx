import { useState } from 'react';
import { StyleSheet } from 'react-native';
import { HrAttendanceOnly } from '@/components/hr/HrAttendanceOnly';
import { HrFoldedRow, HrList } from '@/components/hr/HrList';
import { HrText } from '@/components/hr/HrParts';
import { HrRosterTabs } from '@/components/hr/HrRosterTabs';
import { HrShopRulesSheet } from '@/components/hr/HrShopRulesSheet';
import { Button, Screen } from '@/components/ui';
import { useHrAddress } from '@/hooks/use-hr-address';
import { useHrSender } from '@/hooks/use-hr-answers';
import { SETUP_CHANGES } from '@/hooks/use-hr-roster';
import { useHrShops } from '@/hooks/use-hr-setup';
import { useReadOnlyPlan } from '@/hooks/use-plan';
import { useWholeList } from '@/hooks/use-whole-list';
import { ID } from '@/lib/hr/address';
import { SHOP_WORDS } from '@/lib/hr/roster-words';
import { shopFacts, shopLines } from '@/lib/hr/shop-rules-form';
import type { HrShop } from '@/lib/hr/shop-types';

/** Where each shop is, and what happens with a check-in that is not there. `edit`: the shop whose rules are open. */
export default function HrShopRulesScreen() {
  return (
    <Screen style={styles.screen}>
      <HrAttendanceOnly>
        <ShopRules />
      </HrAttendanceOnly>
    </Screen>
  );
}

const shopId = ({ id }: HrShop) => id;

function ShopRules() {
  const readOnly = useReadOnlyPlan();
  const { asked, change } = useHrAddress({ edit: ID }, ['edit']);
  const shops = useHrShops(true, 0);
  const list = useWholeList(shops, shops.data ?? [], shopId);
  const sender = useHrSender(SETUP_CHANGES);
  // A save sends all the rules of a shop, so the window starts only from rules that were read after it was asked for. Once it is
  // open it stays, also when a later reading fails.
  const [askedAt, setAskedAt] = useState(() => Date.now());
  const isRead = shops.dataUpdatedAt >= askedAt;
  const edited = readOnly || !isRead ? undefined : shops.data?.find(({ id }) => id === asked.edit);
  function edit(id: string) {
    setAskedAt(Date.now());
    change({ edit: id });
    void shops.refetch();
  }

  return (
    <>
      <HrRosterTabs tab="/hr/roster/shops" />
      <HrList
        list={list}
        part=""
        about="the shops"
        header={<HrText tone="muted">{SHOP_WORDS.about}</HrText>}
        empty={{ icon: 'storefront-outline', ...SHOP_WORDS.none }}
        renderItem={(shop) => (
          <HrFoldedRow title={shop.name} text={shopLines(shop).join('\n')} facts={shopFacts(shop)}>
            {readOnly ? null : <Button label={SHOP_WORDS.edit} icon="create-outline" variant="secondary" size="sm" fullWidth={false} loading={shop.id === asked.edit && !isRead && shops.isFetching} accessibilityLabel={`${SHOP_WORDS.edit}: ${shop.name}`} onPress={() => edit(shop.id)} />}
          </HrFoldedRow>
        )}
      />
      {edited ? <HrShopRulesSheet key={edited.id} shop={edited} sender={sender} onClose={() => change({ edit: '' })} /> : null}
    </>
  );
}

const styles = StyleSheet.create({
  screen: { paddingBottom: 0 },
});
