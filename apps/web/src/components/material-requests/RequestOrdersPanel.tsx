import { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Label } from '@/components/ui/label';
import { useMakePurchaseOrder, useMakeRfq, useMakeTransfer, type MaterialRequest } from '@/hooks/use-material-requests';
import { useShops } from '@/hooks/use-shops';
import { useSuppliers } from '@/hooks/use-suppliers';
import { getApiErrorMessage } from '@/lib/api-error';
import { isOneTimeSupplier } from '@/lib/casual-parties';
import { hasPermission } from '@/lib/permissions';
import { useAuthStore } from '@/store/authStore';

const fieldClass = 'h-9 rounded-md border border-input bg-background px-2 text-sm';

/**
 * B3.3c: what has been made from an approved request (purchase orders, RFQs, transfers), and making more for what is
 * still to order: a purchase order from a supplier or an RFQ for a request to buy, a transfer from another shop for a
 * request to move goods.
 */
export function RequestOrdersPanel({ request }: { request: MaterialRequest }) {
  const user = useAuthStore((s) => s.user);
  const navigate = useNavigate();
  const buying = request.purpose === 'PURCHASE';
  const open = request.status === 'APPROVED';
  const canPo = open && buying && hasPermission(user, 'purchase_order:create');
  const canRfq = open && buying && hasPermission(user, 'rfq:write');
  const canTransfer = open && !buying && hasPermission(user, 'stock_transfer:create');
  const suppliers = useSuppliers(undefined, undefined).data ?? [];
  const shops = (useShops().data ?? []).filter((s) => s.id !== request.shopId);
  const makePo = useMakePurchaseOrder();
  const makeRfq = useMakeRfq();
  const makeTransfer = useMakeTransfer();
  const [supplier, setSupplier] = useState('');
  const [fromShopId, setFromShopId] = useState('');
  const fail = (what: string) => (e: unknown) => toast.error(getApiErrorMessage(e, `Could not make the ${what}`));
  const made = [
    ...(request.purchaseOrders ?? []).map((po) => ({ key: po.id, label: `Purchase order ${po.poNumber}`, detail: `${po.supplier} · ${po.status.toLowerCase()}`, to: `/purchase-orders?record=${po.id}` })),
    ...(request.rfqs ?? []).map((r) => ({ key: r.id, label: `Price request ${r.rfqNumber}`, detail: r.status.toLowerCase(), to: `/rfqs/${r.id}` })),
    ...(request.transfers ?? []).map((t) => ({ key: t.id, label: `Transfer ${t.transferNumber}`, detail: `from ${t.fromShop?.shopName ?? 'another shop'} · ${t.status.toLowerCase()}`, to: '/stock-transfers' })),
  ];
  if (!made.length && !canPo && !canRfq && !canTransfer) return null;

  return (
    <div className="space-y-3 border-t pt-3" data-testid="material-request-orders">
      {made.length ? (
        <ul className="space-y-1">
          {made.map((m) => (
            <li key={m.key}>
              <Link className="text-primary underline" to={m.to}>
                {m.label}
              </Link>{' '}
              <span className="text-muted-foreground">{m.detail}</span>
            </li>
          ))}
        </ul>
      ) : null}
      {canPo || canRfq ? (
        <div className="flex flex-wrap items-end gap-2">
          {canPo ? (
            <>
              <div className="space-y-1">
                <Label htmlFor="mr-supplier">Supplier</Label>
                <select id="mr-supplier" className={`${fieldClass} w-64`} value={supplier} onChange={(e) => setSupplier(e.target.value)}>
                  <option value="">Choose a supplier</option>
                  {/* A one-time supplier's order names the seller: made from Purchase Orders, not here. */}
                  {suppliers.filter((s) => !isOneTimeSupplier(s)).map((s) => (
                    <option key={s.id} value={s.supplierName}>
                      {s.supplierName}
                    </option>
                  ))}
                </select>
              </div>
              <Button
                disabled={!supplier || makePo.isPending}
                onClick={() =>
                  makePo.mutate(
                    { id: request.id, supplier },
                    {
                      onSuccess: (po) => {
                        toast.success(`Made purchase order ${po.poNumber ?? ''} for what is still to order`);
                        navigate(`/purchase-orders?record=${po.id}`);
                      },
                      onError: fail('purchase order'),
                    },
                  )
                }
              >
                Create purchase order
              </Button>
            </>
          ) : null}
          {canRfq ? (
            <Button
              variant="outline"
              disabled={makeRfq.isPending}
              onClick={() =>
                makeRfq.mutate(request.id, {
                  onSuccess: (rfq) => {
                    toast.success(`Made price request ${rfq.rfqNumber ?? ''}`);
                    navigate(`/rfqs/${rfq.id}`);
                  },
                  onError: fail('price request'),
                })
              }
            >
              Ask suppliers for prices
            </Button>
          ) : null}
        </div>
      ) : null}
      {canTransfer ? (
        <div className="flex flex-wrap items-end gap-2">
          <div className="space-y-1">
            <Label htmlFor="mr-from-shop">Move from</Label>
            <select id="mr-from-shop" className={`${fieldClass} w-64`} value={fromShopId} onChange={(e) => setFromShopId(e.target.value)}>
              <option value="">Choose a shop</option>
              {shops.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.shopName}
                </option>
              ))}
            </select>
          </div>
          <Button
            disabled={!fromShopId || makeTransfer.isPending}
            onClick={() =>
              makeTransfer.mutate(
                { id: request.id, fromShopId },
                {
                  onSuccess: (t) => {
                    toast.success(`Made transfer ${t.transferNumber ?? ''} for what is still to move`);
                    navigate('/stock-transfers');
                  },
                  onError: fail('transfer'),
                },
              )
            }
          >
            Create transfer
          </Button>
        </div>
      ) : null}
    </div>
  );
}
