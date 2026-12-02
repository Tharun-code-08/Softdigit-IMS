import type { ElementType } from 'react';
import {
  ArrowDownToLine,
  ArrowLeftRight,
  ArrowUpFromLine,
  ClipboardList,
  Handshake,
  PackagePlus,
  ShoppingCart,
  Users,
} from '@/components/ui/icons';

export type DashboardQuickAction = {
  id: string;
  label: string;
  /** Where the action opens. */
  path: string;
  icon: ElementType;
};

type ActionCandidate = DashboardQuickAction & {
  /** The module page whose access decides whether the action is shown. */
  modulePath: string;
};

/** In order: Create sale and Create purchase order first, then the rest. */
const CANDIDATES: ActionCandidate[] = [
  { id: 'create-sale', label: 'Create sale', path: '/pos', modulePath: '/pos', icon: ShoppingCart },
  { id: 'create-po', label: 'Create purchase order', path: '/purchase-orders/new', modulePath: '/purchase-orders', icon: ClipboardList },
  { id: 'add-product', label: 'Add product', path: '/products/new', modulePath: '/products', icon: PackagePlus },
  { id: 'receive-stock', label: 'Receive stock', path: '/goods-receipts/new', modulePath: '/goods-receipts', icon: ArrowDownToLine },
  { id: 'send-stock', label: 'Goods Issues', path: '/goods-issues/new', modulePath: '/goods-issues', icon: ArrowUpFromLine },
  { id: 'move-stock', label: 'Move stock', path: '/stock-transfers/new', modulePath: '/stock-transfers', icon: ArrowLeftRight },
  { id: 'add-customer', label: 'Add customer', path: '/customers/new', modulePath: '/customers', icon: Users },
  { id: 'add-supplier', label: 'Add supplier', path: '/suppliers/new', modulePath: '/suppliers', icon: Handshake },
];

/**
 * The dashboard's quick actions the user may open. A sale is completed at the
 * point of sale (it raises the invoice the sales KPIs count); when the POS is
 * switched off for the organisation but sales orders are on, the action opens a
 * new sales order instead.
 */
export function dashboardQuickActions(usable: (keyOrPath: string) => boolean): DashboardQuickAction[] {
  return CANDIDATES.flatMap(({ modulePath, ...action }) => {
    if (usable(modulePath)) return [action];
    if (action.id === 'create-sale' && usable('/sales')) {
      return [{ ...action, label: 'Create sales order', path: '/sales/new' }];
    }
    return [];
  });
}

export function DashboardQuickActions({
  usable,
  onNavigate,
}: {
  usable: (keyOrPath: string) => boolean;
  onNavigate: (path: string) => void;
}) {
  const actions = dashboardQuickActions(usable);
  if (actions.length === 0) {
    return <p>No quick actions are available for your access.</p>;
  }
  return (
    <div className="context-actions">
      {actions.map(({ id, label, path, icon: Icon }) => (
        <button key={id} type="button" data-testid={`quick-action-${id}`} onClick={() => onNavigate(path)}>
          <Icon />
          {label}
        </button>
      ))}
    </div>
  );
}
