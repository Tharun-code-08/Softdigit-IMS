export type DashboardViewData = {
  totalProducts: number;
  totalStockValue: number;
  lowStockCount: number;
  lowStockCriticalCount: number;
  lowStockWarningCount: number;
  /** Product-location assignments with no stock on hand. */
  outOfStockCount: number;
  /** Accounting currency the period totals are expressed in. */
  baseCurrency: string;
  /** Sales (billed invoices), returns (credit notes) and purchases (confirmed POs) for the selected period. */
  period: {
    from: string;
    to: string;
    salesTotal: number;
    salesCount: number;
    salesReturns: number;
    purchasesTotal: number;
    purchasesCount: number;
  };
  recentTransactions: number;
  recentStockMovements: Array<{
    id: string;
    date: string;
    type: string;
    reference: string;
    productCode: string;
    description: string;
    shopName: string;
    inQty: number;
    outQty: number;
  }>;
  recentSales: Array<{
    id: string;
    invoiceNumber: string;
    invoiceDate: string;
    customer: string;
    totalValue: number;
    currency: string;
    status: string;
  }>;
  monthlyMovement: { month: string; receipts: number; issues: number }[];
  categoryBreakdown: { category: string; count: number }[];
  recentGoodsReceipts: Array<{
    id: string;
    grNumber: string;
    grDate: string;
    supplier: string;
    totalValue: number;
    status: string;
  }>;
  recentGoodsIssues: Array<{
    id: string;
    giNumber: string;
    giDate: string;
    issueReason: string;
    status: string;
  }>;
  lowStockProducts: Array<{
    id: string;
    shopId: string;
    productCode: string;
    description: string;
    category: string;
    currentStock: number;
    minStockLevel: number;
  }>;
  topProducts: Array<{
    id: string;
    productCode: string;
    description: string;
    category: string;
    currentStock: number;
    unitCost: number;
    stockValue: number;
  }>;
  kpiContext: {
    productsAddedThisMonth: number;
    stockValueAvgPerProduct: number;
    transactionsPriorPeriod: number;
    pendingPurchaseOrders: number;
    pendingSalesOrders: number;
  };
};

export const EMPTY_DASHBOARD: DashboardViewData = {
  totalProducts: 0,
  totalStockValue: 0,
  lowStockCount: 0,
  lowStockCriticalCount: 0,
  lowStockWarningCount: 0,
  outOfStockCount: 0,
  baseCurrency: 'INR',
  period: { from: '', to: '', salesTotal: 0, salesCount: 0, salesReturns: 0, purchasesTotal: 0, purchasesCount: 0 },
  recentTransactions: 0,
  recentStockMovements: [],
  recentSales: [],
  kpiContext: {
    productsAddedThisMonth: 0,
    stockValueAvgPerProduct: 0,
    transactionsPriorPeriod: 0,
    pendingPurchaseOrders: 0,
    pendingSalesOrders: 0,
  },
  monthlyMovement: [],
  categoryBreakdown: [],
  recentGoodsReceipts: [],
  recentGoodsIssues: [],
  lowStockProducts: [],
  topProducts: [],
};
