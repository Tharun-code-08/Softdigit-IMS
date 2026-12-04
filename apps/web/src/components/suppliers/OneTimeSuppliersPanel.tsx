import { Link } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { api } from '@/api/client';
import { apiData } from '@/lib/api-data';
import { formatRegionalDate } from '@/lib/format-money';

export type OneTimeParty = {
  name: string;
  phone: string | null;
  email: string | null;
  orderCount: number;
  orders: { id: string; poNumber: string; poDate: string; status: string; totalValue: string | null; currency: string }[];
};

/** The One Time Supplier record's sellers (each person its purchase orders were for), newest order first. */
export function useOneTimeParties(supplierId: string, enabled: boolean) {
  return useQuery({
    queryKey: ['suppliers', 'one-time-parties', supplierId],
    enabled: enabled && Boolean(supplierId),
    queryFn: async () => {
      const res = await api.get(`/suppliers/${supplierId}/one-time-parties`);
      const body = apiData(res) as { data?: OneTimeParty[]; truncated?: boolean } | OneTimeParty[];
      return Array.isArray(body) ? { data: body, truncated: false } : { data: body.data ?? [], truncated: Boolean(body.truncated) };
    },
  });
}

/**
 * On the One Time Supplier record: everyone it has bought from once, with their mobile number, email and purchase
 * orders. They are kept on the orders, not added to the supplier master.
 */
export function OneTimeSuppliersPanel({ supplierId }: { supplierId: string }) {
  const parties = useOneTimeParties(supplierId, true);
  const list = parties.data?.data ?? [];
  return (
    <section className="space-y-2" data-testid="one-time-suppliers">
      <h3 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">One-time suppliers</h3>
      {parties.isLoading ? (
        <p className="text-muted-foreground">Loading…</p>
      ) : parties.isError ? (
        <p className="text-destructive">Could not load the one-time suppliers.</p>
      ) : list.length === 0 ? (
        <p className="text-muted-foreground">None yet. Choose “One Time Supplier” as the PO type to buy from someone once.</p>
      ) : (
        <ul className="divide-y rounded-md border">
          {list.map((party) => (
            <li key={`${party.name}|${party.phone ?? ''}`} className="space-y-1 p-3">
              <p className="font-medium">{party.name}</p>
              <p className="text-xs text-muted-foreground">{[party.phone, party.email].filter(Boolean).join(' · ') || 'No contact details'}</p>
              <p className="text-xs">
                {party.orders.slice(0, 5).map((order, index) => (
                  <span key={order.id}>
                    {index ? ', ' : ''}
                    <Link to={`/purchase-orders?record=${order.id}`} className="hover:underline">
                      {order.poNumber}
                    </Link>{' '}
                    <span className="text-muted-foreground">({formatRegionalDate(order.poDate)})</span>
                  </span>
                ))}
                {party.orderCount > 5 ? <span className="text-muted-foreground"> and {party.orderCount - 5} more</span> : null}
              </p>
            </li>
          ))}
        </ul>
      )}
      {parties.data?.truncated ? <p className="text-xs text-muted-foreground">Showing the latest 1,000 one-time orders.</p> : null}
    </section>
  );
}
