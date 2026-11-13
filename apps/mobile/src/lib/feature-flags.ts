export const features = {
  mobilePurchaseOrders: true,
  mobileGoodsReceipts: true,
  mobileSalesOrders: true,
  // Hidden from mobile navigation per module restructuring — routes, APIs,
  // permissions, and relations all stay intact (used by PO/RFQ/quotations).
  mobileInvoices: true,
  mobileSuppliers: true,
  mobileCustomers: true,
  mobileReports: true,
  mobileWarehouses: true,
  mobileBarcodePrint: true,
  // Runs on the API's stocktake workflow (count, submit, approve, post).
  mobileStockCount: true,
  mobilePdfExport: true,
  mobileGlobalSearch: true,
  mobileApprovals: true,
  mobileOfflineCache: true,
} as const;
