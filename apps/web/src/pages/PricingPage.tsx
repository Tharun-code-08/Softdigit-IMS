import { useSearchParams } from 'react-router-dom';
import { AppLayout } from '@/components/AppLayout';
import { PriceCheck } from '@/components/pricing/PriceCheck';
import { PriceListsSection } from '@/components/pricing/PriceListsSection';
import { PricingRulesSection } from '@/components/pricing/PricingRulesSection';
import { PageHeader } from '@/components/shared/page-header';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { useCrmNodes } from '@/hooks/use-crm';
import { useCustomers } from '@/hooks/use-customers';
import { pathOf } from '@/lib/crm-tree';
import { usePriceLists, usePricingRules } from '@/hooks/use-pricing';
import { useProducts } from '@/hooks/use-products';
import { useShops } from '@/hooks/use-shops';
import { hasPermission } from '@/lib/permissions';
import { useAuthStore } from '@/store/authStore';

const TABS = ['lists', 'rules', 'check'] as const;
type Tab = (typeof TABS)[number];

/**
 * Pricing (B2.1): price lists with their item prices, pricing rules, and a price check. Changing
 * prices needs product:write; everyone who can see products can read them and check a price.
 */
export function PricingPage() {
  const canEdit = hasPermission(useAuthStore((s) => s.user), 'product:write');
  const [params, setParams] = useSearchParams();
  const tab: Tab = (TABS as readonly string[]).includes(params.get('tab') ?? '') ? (params.get('tab') as Tab) : 'lists';
  const { data: lists = [], isLoading: listsLoading } = usePriceLists();
  const { data: rules = [], isLoading: rulesLoading } = usePricingRules();
  const { data: shops = [] } = useShops();
  const { data: customers = [] } = useCustomers(undefined, { fetchAll: true });
  const productsQuery = useProducts({ companyCatalog: true, isActive: true, limit: 500, page: 1 });
  const products = productsQuery.data?.items ?? [];
  // B2.2: lists and rules can be for a customer group (empty while customer groups are off).
  const { data: groupNodes = [] } = useCrmNodes('customer-groups');
  const groups = groupNodes.filter((g) => g.isActive).map((g) => ({ id: g.id, name: pathOf(g.id, groupNodes) })).sort((a, b) => a.name.localeCompare(b.name));
  const shared = { shops, customers, products, groups };
  return (
    <AppLayout active="Pricing">
      <div className="space-y-6">
        <PageHeader title="Pricing" description="Price lists for customers and shops, and the discounts and offers on top of them" />
        <Tabs
          value={tab}
          onValueChange={(value) =>
            setParams(
              (p) => {
                const next = new URLSearchParams(p);
                if (value === 'lists') next.delete('tab');
                else next.set('tab', value);
                return next;
              },
              { replace: true },
            )
          }
        >
          <TabsList>
            <TabsTrigger value="lists">Price lists ({lists.length})</TabsTrigger>
            <TabsTrigger value="rules">Pricing rules ({rules.length})</TabsTrigger>
            <TabsTrigger value="check">Check a price</TabsTrigger>
          </TabsList>
          <TabsContent value="lists" className="pt-4">
            {listsLoading ? <p className="text-sm text-muted-foreground">Loading…</p> : <PriceListsSection lists={lists} canEdit={canEdit} {...shared} />}
          </TabsContent>
          <TabsContent value="rules" className="pt-4">
            {rulesLoading ? <p className="text-sm text-muted-foreground">Loading…</p> : <PricingRulesSection rules={rules} canEdit={canEdit} {...shared} />}
          </TabsContent>
          <TabsContent value="check" className="pt-4">
            <PriceCheck lists={lists} rules={rules} shops={shops} customers={customers} products={products} />
          </TabsContent>
        </Tabs>
      </div>
    </AppLayout>
  );
}

export default PricingPage;
