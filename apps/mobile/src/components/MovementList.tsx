import { useState, type ReactNode } from 'react';
import { router, type Href } from 'expo-router';
import { DaysFilterSheet } from '@/components/DaysFilterSheet';
import { ListPage } from '@/components/kit/ListPage';
import { OpenCard } from '@/components/kit/OpenCard';
import { Section, Statuses, Words } from '@/components/kit/Parts';
import { useActionContext } from '@/hooks/use-actions';
import { useListAddress } from '@/hooks/use-list-address';
import { useShopScope } from '@/hooks/use-shop-scope';
import { useStockMovements } from '@/hooks/use-stock-ledger';
import { rangeText } from '@/lib/day-range';
import { formatDate, humanizeCode } from '@/lib/format';
import { DAY } from '@/lib/kit/address';
import { companyToday } from '@/lib/kit/clock';
import type { Status } from '@/lib/kit/status';
import { movedText, movementDays, movementRoute, type StockMovement } from '@/lib/stock-movements';

/**
 * What came in and went out, of one product or of all of them, with its days and its search in the address of the page. A row opens its document, where this
 * person may see it. `shopId`: '' for every shop.
 */
export function MovementList({ productId, shopId, children }: { productId?: string; shopId: string; children?: ReactNode }) {
  const { sees } = useActionContext();
  // A row names its shop only while they are of several.
  const namesShops = useShopScope().shops.length > 1 && !shopId;
  const { asked, change, isFiltered, showAll } = useListAddress({ search: 'search', from: DAY, to: DAY });
  const days = movementDays(asked, companyToday());
  const list = useStockMovements({ productId, shopId, ...days, search: asked.search });
  const [isFiltering, setFiltering] = useState(false);

  function drawRow(movement: StockMovement) {
    const { transactionDate, transactionType, referenceNumber, productCode, description, inQty, balanceQty, shopName } = movement;
    const when = [formatDate(transactionDate), humanizeCode(transactionType)];
    const title = productId ? when.join(' · ') : description || productCode;
    const about = [...(productId ? [] : when), referenceNumber, namesShops ? shopName : null].filter(Boolean).join(' · ');
    const statuses: Status[] = [{ label: movedText(movement), tone: inQty > 0 ? 'success' : 'danger' }, { label: `Balance ${balanceQty}`, tone: 'default' }];
    const route = movementRoute(movement, sees);
    if (route) return <OpenCard title={title} about={about} statuses={statuses} hint="Opens the document" onPress={() => router.push(route as Href)} />;
    return (
      <Section>
        <Words tone="strong">{title}</Words>
        {about ? <Words tone="muted">{about}</Words> : null}
        <Statuses statuses={statuses} />
      </Section>
    );
  }

  return (
    <>
      <ListPage
        list={list}
        about="the movements"
        part={JSON.stringify({ shopId, ...days, search: asked.search })}
        search={{ value: asked.search, placeholder: productId ? 'Search by document number' : 'Search by number, name or code', onSearch: (search) => change({ search }) }}
        shown={rangeText(days)}
        isFiltered={isFiltered}
        onShowAll={showAll}
        onFilter={() => setFiltering(true)}
        empty={{ icon: 'trending-up-outline', message: 'Nothing came in or went out on these days.' }}
        renderItem={drawRow}
      >
        {children}
      </ListPage>
      {isFiltering ? <DaysFilterSheet title="Choose the days" range={days} onShow={({ from, to }) => change({ from, to })} onClose={() => setFiltering(false)} /> : null}
    </>
  );
}
