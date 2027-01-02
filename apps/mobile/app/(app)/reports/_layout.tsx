import { sectionLayout } from '@/components/kit/section-layout';

export const unstable_settings = { initialRouteName: 'index' };

export default sectionLayout({
  index: 'Reports', sales: 'Sales', shops: 'Compare shops', profitability: 'Profitability', overview: 'Stock at a glance', 'stock-ageing': 'Stock ageing', 'dead-stock': 'Dead stock', reorder: 'Reorder', movement: 'Stock movement',
});
