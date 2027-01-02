import { useEffect, useRef, useState } from 'react';
import { StyleSheet } from 'react-native';
import { router, type Href } from 'expo-router';
import { confirmAction } from '@/components/ConfirmSheet';
import { FilterChips } from '@/components/FilterChips';
import { ListBar, ListPage } from '@/components/kit/ListPage';
import { OpenCard } from '@/components/kit/OpenCard';
import { Buttons, Section, Statuses, Words } from '@/components/kit/Parts';
import { TickCard } from '@/components/kit/TickCard';
import { PermissionGate } from '@/components/PermissionGate';
import { ProductSearch } from '@/components/ProductSearch';
import { SelectSheet } from '@/components/SelectSheet';
import { showToast } from '@/components/Toast';
import { Button, Muted, Screen } from '@/components/ui';
import { Unavailable } from '@/components/Unavailable';
import { useLinkFilter } from '@/hooks/use-apps';
import { useListAddress } from '@/hooks/use-list-address';
import { useLowStock } from '@/hooks/use-low-stock';
import { useMobileConfig } from '@/hooks/use-mobile-config';
import { useOnReturn } from '@/hooks/use-on-return';
import { useOrdering } from '@/hooks/use-ordering';
import { useListShop, useShopScope } from '@/hooks/use-shop-scope';
import { PRODUCTS } from '@/lib/apps/manifest';
import { isClosedToAll } from '@/lib/apps/resolve';
import { moduleBlockedMessage } from '@/lib/auth/access-state';
import { ALL_SHOPS } from '@/lib/context-line';
import { ID } from '@/lib/kit/address';
import { comingText, lastOrderText, leftToOrder, lowStockStatus, lowStockText, type LowStockRow } from '@/lib/low-stock';
import { allToTick, coveredQuestion, isCovered, NO_TICKS, sellerChoices, stillToTick, tickedShop, tickedText, tickKey, toOrderFrom, whyNotTicked, withoutTicks, withTick } from '@/lib/low-stock-ticks';
import { seedLine, type OrderSeed } from '@/lib/order-seed';
import { EVERY_SHOP } from '@/lib/working-shop';

/** The list of the products can be narrowed to what is low without the reports. */
const IN_PRODUCTS = { label: 'See low stock in Products', href: '/products?show=low_stock' as Href };

/** What is at or below its minimum. The server shows it to whoever may see stock, so here the page says itself when reports are off or not in the plan. */
export default function LowStockScreen() {
  const seesProducts = useLinkFilter()(PRODUCTS);
  const reports = useMobileConfig({ passive: true }).data?.modules.reports;
  return (
    <PermissionGate permission={['report:view', 'stock:read']}>
      {reports && isClosedToAll(reports) ? <Unavailable title={reports.blockedBy === 'plan' ? 'Not in your plan' : undefined} message={moduleBlockedMessage(reports)} exit={seesProducts ? IN_PRODUCTS : undefined} /> : <LowStock />}
    </PermissionGate>
  );
}

const SEARCH = 'Search by name or code';
const openProduct = (id: string) => router.push(`/products/${id}` as Href);

/** Products are ticked here, and ordered or asked for together: for one shop, from one supplier. What is not on the order stays ticked for the next. */
function LowStock() {
  const canOpen = useLinkFilter()(PRODUCTS);
  const { shops, shopId: workingShop } = useShopScope();
  // The shop is no filter: it says whose stock it is, as the notice or the figure on Home has it.
  const { asked, change, isFiltered, showAll } = useListAddress({ search: 'search', shop: ID }, ['shop']);
  const shop = useListShop(true, asked.shop);
  const list = useLowStock({ shopId: shop.shopId, search: asked.search });
  const { total, rows } = list;

  const { canOrder, canAsk, open } = useOrdering();
  const canTick = canOrder || canAsk;
  const [ticks, setTicks] = useState(NO_TICKS);
  const [isAskingWho, setAskingWho] = useState(false);
  const ticked = [...ticks.values()];
  const free = canTick ? allToTick(rows, ticks) : [];
  // Ordered by somebody meanwhile.
  useEffect(() => setTicks((now) => stillToTick(now, rows)), [rows]);
  /** What went into a form. Once it is there, its draft has it, and it is not ticked any more. */
  const handed = useRef<{ seed: OrderSeed; rows: readonly LowStockRow[] } | null>(null);
  useOnReturn(() => {
    const before = handed.current;
    handed.current = null;
    if (before?.seed.isTaken) setTicks((now) => withoutTicks(now, before.rows));
  });

  async function tick(row: LowStockRow): Promise<void> {
    if (ticks.has(tickKey(row))) return setTicks((now) => withoutTicks(now, [row]));
    const why = whyNotTicked(row, ticks);
    if (why) return showToast(why, 'info');
    if (isCovered(row) && !(await confirmAction(coveredQuestion(row)))) return;
    setTicks((now) => withTick(now, row));
  }
  function hand(form: 'order' | 'request', chosen?: string): void {
    const shopId = tickedShop(ticks);
    if (!shopId) return;
    const { rows: these, supplier } = form === 'order' ? toOrderFrom(ticked, chosen) : { rows: ticked, supplier: null };
    const seed: OrderSeed = { shopId, supplier, lines: these.map((row) => seedLine({ ...row, name: row.name || row.productCode })) };
    if (open(form, seed)) handed.current = { seed, rows: these };
  }

  const shopOfTicks = shops.length > 1 ? shops.find(({ id }) => id === tickedShop(ticks))?.shopName : undefined;
  const shopOfFree = shops.length > 1 && !shop.shopId ? shops.find(({ id }) => id === free[0]?.shopId)?.shopName : undefined;
  return (
    <Screen style={styles.screen}>
      <ListPage
        list={list}
        about="what is low"
        part={`${shop.shopId}${asked.search ?? ''}`}
        search={canOpen ? undefined : { value: asked.search, placeholder: SEARCH, onSearch: (search) => change({ search }) }}
        shown={total === null ? undefined : `${total} product${total === 1 ? '' : 's'}${shop.shown ? ` in ${shop.shown}` : ''}`}
        isFiltered={isFiltered}
        onShowAll={showAll}
        empty={{ icon: 'checkmark-circle-outline', message: 'No product is below its minimum stock level.' }}
        header={free.length > 0 || ticks.size > 0 ? (
          <Buttons>
            {free.length > 0 ? <Button label={`Tick all${shopOfFree ? ` in ${shopOfFree}` : ''}`} icon="checkbox-outline" variant="ghost" size="sm" fullWidth={false} onPress={() => setTicks((now) => free.reduce(withTick, now))} /> : null}
            {ticks.size > 0 ? <Button label="Untick all" variant="ghost" size="sm" fullWidth={false} onPress={() => setTicks(NO_TICKS)} /> : null}
          </Buttons>
        ) : undefined}
        bar={ticks.size > 0 ? (
          <ListBar words={`${tickedText(ticks)}${shopOfTicks ? ` in ${shopOfTicks}` : ''}`}>
            {canAsk ? <Button label="Ask for it" variant="secondary" size="sm" fullWidth={false} onPress={() => hand('request')} /> : null}
            {canOrder ? <Button label="Order" size="sm" fullWidth={false} onPress={() => (sellerChoices(ticked) ? setAskingWho(true) : hand('order'))} /> : null}
          </ListBar>
        ) : undefined}
        renderItem={(row) => {
          const title = row.name || row.productCode;
          const left = leftToOrder(row);
          const coming = comingText(row);
          const about = [
            [row.productCode, lowStockText(row), shop.nameOf(row.shopId, row.shopName)].filter(Boolean).join(' · '),
            [coming, canTick && left > 0 ? `order ${left}${coming ? ' more' : ''}` : null].filter(Boolean).join(' · '),
            lastOrderText(row),
          ].filter(Boolean);
          const statuses = [lowStockStatus(row)];
          if (canTick && row.shopId) {
            return <TickCard title={title} about={about} statuses={statuses} hint="Opens the product" tick={{ isOn: ticks.has(tickKey(row)), onChange: () => void tick(row) }} onPress={canOpen ? () => openProduct(row.productId) : undefined} />;
          }
          if (canOpen) return <OpenCard title={title} about={about[0]} statuses={statuses} hint="Opens the product" onPress={() => openProduct(row.productId)}>{about.slice(1).map((line) => <Muted key={line}>{line}</Muted>)}</OpenCard>;
          return (
            <Section>
              <Words tone="strong">{title}</Words>
              {about.map((line) => <Words key={line} tone="muted">{line}</Words>)}
              <Statuses statuses={statuses} />
            </Section>
          );
        }}
      >
        {canOpen ? <ProductSearch search={asked.search} placeholder={SEARCH} shopId={shop.shopId || workingShop} onSearch={(search) => change({ search })} onFound={({ id }) => openProduct(id)} /> : null}
        {shops.length > 1 ? (
          <FilterChips options={[{ value: EVERY_SHOP, label: ALL_SHOPS }, ...shops.map(({ id, shopName }) => ({ value: id, label: shopName }))]} value={shop.shopId || EVERY_SHOP} onChange={(id) => change({ shop: id })} keepsChosenInView />
        ) : null}
      </ListPage>
      <SelectSheet visible={isAskingWho} title="Order from whom?" options={sellerChoices(ticked) ?? []} value="-" onSelect={(chosen) => hand('order', chosen)} onClose={() => setAskingWho(false)} />
    </Screen>
  );
}

const styles = StyleSheet.create({ screen: { paddingBottom: 0 } });
