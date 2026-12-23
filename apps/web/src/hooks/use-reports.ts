import { keepPreviousData, useQuery, useMutation } from '@tanstack/react-query';
import { useDebouncedValue } from '@/hooks/use-debounced-value';
import { api } from '@/api/client';
import {
  getActionCenter,
  getCustomerAging,
  getDeadStockReport,
  getProductProfitability,
  getReorderIntelligence,
  type CustomerAgingFilters,
  type DeadStockFilters,
  type ProfitabilityFilters,
  type ReorderFilters,
} from '@/api/reports';
import { removeIn, useOptimisticMutation } from '@/lib/optimistic';

export type ReportFilters = {
  shopId?: string;
  productId?: string;
  category?: string;
  dateFrom?: string;
  dateTo?: string;
  page?: number;
  limit?: number;
  poNumber?: string;
  supplier?: string;
  poStatus?: string;
  orderNumber?: string;
  customer?: string;
  salesStatus?: string;
  grNumber?: string;
  grStatus?: string;
  agingBucket?: string;
  /** Free-text search for the paged registers (low stock, stock ledger, GR, GI). */
  search?: string;
  /** Goods issue reason (GI register). */
  giReason?: string;
};

export type Pagination = { page: number; limit: number; totalCount: number };

/** One server page of a register, with figures that cover every page. */
export type RegisterPage<Row, Summary = Record<string, never>> = {
  rows: Row[];
  pagination?: Pagination;
  summary: Summary;
};

function pageReply(data: unknown): { rows: Array<Record<string, unknown>>; pagination?: Pagination; summary: Record<string, unknown> } {
  // A paged reply is { rows, pagination, summary? }; an older API returns the plain list.
  if (Array.isArray(data)) return { rows: data, summary: {} };
  const body = (data ?? {}) as Record<string, unknown>;
  return {
    rows: Array.isArray(body.rows) ? (body.rows as Array<Record<string, unknown>>) : [],
    pagination: body.pagination as Pagination | undefined,
    summary: (body.summary ?? {}) as Record<string, unknown>,
  };
}

export const reportKeys = {
  all: ['reports'] as const,
  inventory: (filters: ReportFilters) => [...reportKeys.all, 'inventory', filters] as const,
  lowStock: (filters: ReportFilters) => [...reportKeys.all, 'low-stock', filters] as const,
  fastMoving: (filters: ReportFilters) => [...reportKeys.all, 'fast-moving', filters] as const,
  grRegister: (filters: ReportFilters) => [...reportKeys.all, 'gr-register', filters] as const,
  giRegister: (filters: ReportFilters) => [...reportKeys.all, 'gi-register', filters] as const,
  stockLedger: (filters: ReportFilters) => [...reportKeys.all, 'stock-ledger', filters] as const,
  shopSummary: (filters: ReportFilters) => [...reportKeys.all, 'shop-summary', filters] as const,
  overview: (filters: ReportFilters) => [...reportKeys.all, 'overview', filters] as const,
  poSummary: (filters: ReportFilters) => [...reportKeys.all, 'po-summary', filters] as const,
  salesSummary: (filters: ReportFilters) => [...reportKeys.all, 'sales-summary', filters] as const,
  executiveSummary: (filters: ReportFilters) =>
    [...reportKeys.all, 'executive-summary', filters] as const,
  inventoryAging: (filters: ReportFilters) =>
    [...reportKeys.all, 'inventory-aging', filters] as const,
  rfqSummary: (filters: ReportFilters) => [...reportKeys.all, 'rfq-summary', filters] as const,
  savedFilters: (reportType?: string) => [...reportKeys.all, 'saved-filters', reportType] as const,
  actionCenter: (shopId?: string) => [...reportKeys.all, 'action-center', shopId ?? null] as const,
  deadStock: (filters: DeadStockFilters) => [...reportKeys.all, 'dead-stock', filters] as const,
  reorder: (filters: ReorderFilters) => [...reportKeys.all, 'reorder-intelligence', filters] as const,
  profitability: (filters: ProfitabilityFilters) => [...reportKeys.all, 'product-profitability', filters] as const,
  customerAging: (filters: CustomerAgingFilters) => [...reportKeys.all, 'customer-aging', filters] as const,
};

function toNumber(value: unknown): number {
  const n = Number(value);
  return Number.isFinite(n) ? n : 0;
}

function normalizeInventoryRows(rows: Array<Record<string, unknown>>) {
  return rows.map((row) => ({
    id: String(row.product_id ?? row.id ?? ''),
    productCode: String(row.product_code ?? row.productCode ?? ''),
    description: String(row.description ?? ''),
    category: String(row.category ?? 'General'),
    openingStock: toNumber(row.opening_stock ?? row.openingStock),
    currentStock: toNumber(row.current_stock ?? row.currentStock),
    minStockLevel: toNumber(row.min_stock_level ?? row.minStockLevel),
    value: toNumber(row.value),
  }));
}

function normalizeLowStockRows(rows: Array<Record<string, unknown>>) {
  return rows.map((row) => ({
    id: String(row.product_id ?? row.id ?? ''),
    productCode: String(row.product_code ?? row.productCode ?? ''),
    description: String(row.description ?? ''),
    category: String(row.category ?? 'General'),
    currentStock: toNumber(row.current_stock ?? row.currentStock),
    minStockLevel: toNumber(row.min_stock_level ?? row.minStockLevel),
  }));
}

function normalizeGrRows(rows: Array<Record<string, unknown>>) {
  return rows.map((row) => {
    const items = Array.isArray(row.items) ? row.items : [];
    const totalValue = items.reduce((sum, item) => sum + toNumber((item as Record<string, unknown>).lineValue), 0);
    return {
      id: String(row.id ?? ''),
      grNumber: String(row.grNumber ?? row.gr_number ?? ''),
      grDate: String(row.grDate ?? row.gr_date ?? new Date().toISOString()),
      supplier: String(
        row.supplierName ?? row.supplier_name ?? row.supplier ?? '',
      ),
      itemCount: items.length,
      totalValue,
      status: String(row.status ?? ''),
    };
  });
}

function normalizeGiRows(rows: Array<Record<string, unknown>>) {
  return rows.map((row) => {
    const items = Array.isArray(row.items) ? row.items : [];
    return {
      id: String(row.id ?? ''),
      giNumber: String(row.giNumber ?? row.gi_number ?? ''),
      giDate: String(row.giDate ?? row.gi_date ?? new Date().toISOString()),
      issueReason: String(row.issueReason ?? row.issue_reason ?? ''),
      itemCount: items.length,
      status: String(row.status ?? ''),
    };
  });
}

function normalizeStockLedgerRows(rows: Array<Record<string, unknown>>) {
  return rows.map((row) => ({
    id: String(row.id ?? ''),
    date: String(row.transactionDate ?? row.transaction_date ?? new Date().toISOString()),
    productCode: String(row.productCode ?? row.product_code ?? ''),
    description: String(row.description ?? ''),
    type: String(row.transactionType ?? row.transaction_type ?? ''),
    inQty: toNumber(row.inQty ?? row.in_qty),
    outQty: toNumber(row.outQty ?? row.out_qty),
    balance: toNumber(row.balanceQty ?? row.balance_qty),
    reference: String(row.referenceNumber ?? row.reference_number ?? row.referenceId ?? ''),
  }));
}

function normalizeShopSummaryRows(rows: Array<Record<string, unknown>>) {
  return rows.map((row) => ({
    shopId: String(row.shop_id ?? row.shopId ?? ''),
    shopName: String(row.shop_name ?? row.shopName ?? ''),
    totalProducts: toNumber(row.sku_count ?? row.totalProducts),
    totalStockValue: toNumber(row.stock_value ?? row.totalStockValue),
    lowStockCount: toNumber(row.low_stock_count ?? row.lowStockCount),
    totalGR: toNumber(row.total_gr ?? row.totalGR),
    totalGI: toNumber(row.total_gi ?? row.totalGI),
    salesValue: toNumber(row.sales_value ?? row.salesValue),
  }));
}

/**
 * The filters every report endpoint reads (see buildParams). Queries keyed on these alone
 * don't refetch when a filter for another report, such as a PO number, changes.
 */
function baseFilters(filters: ReportFilters): ReportFilters {
  const { shopId, productId, category, dateFrom, dateTo, page, limit } = filters;
  return { shopId, productId, category, dateFrom, dateTo, page, limit };
}

/** Reports of stock as it stands today: the period picker doesn't apply, so no dates are sent. */
function undatedFilters(filters: ReportFilters): ReportFilters {
  const { dateFrom: _from, dateTo: _to, ...rest } = baseFilters(filters);
  return rest;
}

/** Text filters wait for typing to pause, so each keystroke isn't a new request. */
function useSettledTextFilters(filters: ReportFilters): ReportFilters {
  const text = useDebouncedValue(
    [filters.poNumber, filters.supplier, filters.orderNumber, filters.customer, filters.grNumber, filters.search].join('\u0000'),
    300,
  );
  const [poNumber, supplier, orderNumber, customer, grNumber, search] = text.split('\u0000').map((v) => v || undefined);
  return { ...filters, poNumber, supplier, orderNumber, customer, grNumber, search: search?.trim() || undefined };
}

/**
 * Shared query options for reports: while new filters load, the previous result stays on
 * screen (isPlaceholderData is true), so tables and charts don't collapse and make the page jump.
 */
const KEEP_PREVIOUS = { placeholderData: keepPreviousData } as const;

function buildParams(filters: ReportFilters): URLSearchParams {
  const params = new URLSearchParams();
  if (filters.shopId) params.set('shop_id', filters.shopId);
  if (filters.productId) params.set('product_id', filters.productId);
  if (filters.category) params.set('category', filters.category);
  if (filters.dateFrom) params.set('date_from', filters.dateFrom);
  if (filters.dateTo) params.set('date_to', filters.dateTo);
  if (filters.page) params.set('page', String(filters.page));
  if (filters.limit) params.set('limit', String(filters.limit));
  if (filters.search) params.set('q', filters.search);
  return params;
}

/** The register's query string, page always set so the API answers one page. */
function pagedParams(filters: ReportFilters): URLSearchParams {
  const params = buildParams(filters);
  params.set('page', String(filters.page ?? 1));
  return params;
}

export function useInventoryReport(rawFilters: ReportFilters = {}) {
  const filters = baseFilters(rawFilters);
  return useQuery({
    ...KEEP_PREVIOUS,
    queryKey: reportKeys.inventory(filters),
    queryFn: async () => {
      const res = await api.get(`/reports/inventory?${buildParams(filters)}`);
      const rows = Array.isArray(res.data.data) ? res.data.data : [];
      return normalizeInventoryRows(rows);
    },
  });
}

export type LowStockRow = ReturnType<typeof normalizeLowStockRows>[number];

export function useLowStockReport(rawFilters: ReportFilters = {}) {
  const settled = useSettledTextFilters(rawFilters);
  const filters = { ...undatedFilters(settled), search: settled.search };
  return useQuery({
    ...KEEP_PREVIOUS,
    queryKey: reportKeys.lowStock(filters),
    queryFn: async (): Promise<RegisterPage<LowStockRow, { bands: Record<string, number> }>> => {
      const res = await api.get(`/reports/low-stock?${pagedParams(filters)}`);
      const reply = pageReply(res.data.data);
      const bands = (reply.summary.bands ?? {}) as Record<string, number>;
      return { rows: normalizeLowStockRows(reply.rows), pagination: reply.pagination, summary: { bands } };
    },
  });
}

export function useFastMovingReport(
  filters: ReportFilters = {},
  options?: { enabled?: boolean },
) {
  return useQuery({
    queryKey: reportKeys.fastMoving(filters),
    enabled: options?.enabled ?? Boolean(filters.shopId && filters.dateFrom && filters.dateTo),
    queryFn: async () => {
      const res = await api.get(`/reports/fast-moving?${buildParams(filters)}`);
      return Array.isArray(res.data?.data) ? res.data.data : [];
    },
  });
}

export type GrRow = ReturnType<typeof normalizeGrRows>[number];
export type GiRow = ReturnType<typeof normalizeGiRows>[number];
export type StockLedgerRow = ReturnType<typeof normalizeStockLedgerRows>[number];

function grParams(filters: ReportFilters, params: URLSearchParams) {
  if (filters.grNumber) params.set('gr_number', filters.grNumber);
  if (filters.grStatus) params.set('status', filters.grStatus);
  return params;
}

export function useGrRegister(rawFilters: ReportFilters = {}) {
  const settled = useSettledTextFilters(rawFilters);
  const filters = { ...baseFilters(settled), grNumber: settled.grNumber, grStatus: settled.grStatus, search: settled.search };
  return useQuery({
    ...KEEP_PREVIOUS,
    queryKey: reportKeys.grRegister(filters),
    queryFn: async (): Promise<RegisterPage<GrRow, { totalValue: number; itemCount: number }>> => {
      const res = await api.get(`/reports/gr-register?${grParams(filters, pagedParams(filters))}`);
      const reply = pageReply(res.data.data);
      return {
        rows: normalizeGrRows(reply.rows),
        pagination: reply.pagination,
        summary: { totalValue: toNumber(reply.summary.totalValue), itemCount: toNumber(reply.summary.itemCount) },
      };
    },
  });
}

export function useGiRegister(rawFilters: ReportFilters = {}) {
  const settled = useSettledTextFilters(rawFilters);
  const filters = { ...baseFilters(settled), search: settled.search, giReason: settled.giReason };
  return useQuery({
    ...KEEP_PREVIOUS,
    queryKey: reportKeys.giRegister(filters),
    queryFn: async (): Promise<RegisterPage<GiRow, { monthly: Array<{ month: string; count: number }>; reasons: string[] }>> => {
      const params = pagedParams(filters);
      if (filters.giReason) params.set('reason', filters.giReason);
      const res = await api.get(`/reports/gi-register?${params}`);
      const reply = pageReply(res.data.data);
      return {
        rows: normalizeGiRows(reply.rows),
        pagination: reply.pagination,
        summary: {
          monthly: Array.isArray(reply.summary.monthly) ? (reply.summary.monthly as Array<{ month: string; count: number }>) : [],
          reasons: Array.isArray(reply.summary.reasons) ? (reply.summary.reasons as string[]) : [],
        },
      };
    },
  });
}

export function useStockLedger(rawFilters: ReportFilters = {}) {
  const settled = useSettledTextFilters(rawFilters);
  const filters = { ...baseFilters(settled), search: settled.search };
  return useQuery({
    ...KEEP_PREVIOUS,
    queryKey: reportKeys.stockLedger(filters),
    queryFn: async (): Promise<RegisterPage<StockLedgerRow>> => {
      const res = await api.get(`/reports/stock-ledger?${pagedParams(filters)}`);
      const reply = pageReply(res.data.data);
      return { rows: normalizeStockLedgerRows(reply.rows), pagination: reply.pagination, summary: {} };
    },
  });
}

/**
 * Every row of a register for the CSV download (the API's unpaged list, up to its row cap),
 * with the filters on screen. The page itself only holds one page.
 */
export async function fetchRegisterForExport(kind: 'low-stock', rawFilters: ReportFilters): Promise<LowStockRow[]>;
export async function fetchRegisterForExport(kind: 'gr-register', rawFilters: ReportFilters): Promise<GrRow[]>;
export async function fetchRegisterForExport(kind: 'gi-register', rawFilters: ReportFilters): Promise<GiRow[]>;
export async function fetchRegisterForExport(kind: 'stock-ledger', rawFilters: ReportFilters): Promise<StockLedgerRow[]>;
export async function fetchRegisterForExport(
  kind: 'low-stock' | 'gr-register' | 'gi-register' | 'stock-ledger',
  rawFilters: ReportFilters,
): Promise<LowStockRow[] | GrRow[] | GiRow[] | StockLedgerRow[]> {
  const base = kind === 'low-stock' ? undatedFilters(rawFilters) : baseFilters(rawFilters);
  const params = buildParams({ ...base, page: undefined, limit: undefined, search: rawFilters.search?.trim() || undefined });
  if (kind === 'gr-register') grParams(rawFilters, params);
  if (kind === 'gi-register' && rawFilters.giReason) params.set('reason', rawFilters.giReason);
  const res = await api.get(`/reports/${kind}?${params}`);
  const rows = pageReply(res.data.data).rows;
  if (kind === 'low-stock') return normalizeLowStockRows(rows);
  if (kind === 'gr-register') return normalizeGrRows(rows);
  if (kind === 'gi-register') return normalizeGiRows(rows);
  return normalizeStockLedgerRows(rows);
}

/**
 * Downloads the PO or sales report file the API builds from every matching row (not just the
 * page on screen). Resolves to whether the file stopped at the API's row cap.
 */
export async function downloadOrderReport(kind: 'po' | 'sales', rawFilters: ReportFilters, fileName: string): Promise<{ truncated: boolean }> {
  const filters = baseFilters(rawFilters);
  const params = buildParams({ ...filters, page: undefined, limit: undefined });
  if (kind === 'po') {
    if (rawFilters.poNumber) params.set('po_number', rawFilters.poNumber);
    if (rawFilters.supplier) params.set('supplier', rawFilters.supplier);
    if (rawFilters.poStatus) params.set('status', rawFilters.poStatus);
  } else {
    if (rawFilters.orderNumber) params.set('order_number', rawFilters.orderNumber);
    if (rawFilters.customer) params.set('customer', rawFilters.customer);
    if (rawFilters.salesStatus) params.set('status', rawFilters.salesStatus);
  }
  params.set('format', 'csv');
  const res = await api.get(`/reports/${kind === 'po' ? 'po-summary' : 'sales-summary'}/export?${params}`, { responseType: 'blob' });
  const url = URL.createObjectURL(res.data as Blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = fileName;
  link.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  const header = (res.headers as Record<string, unknown> | undefined)?.['x-export-truncated'];
  return { truncated: String(header ?? '') === 'true' };
}

export function useShopSummary(rawFilters: ReportFilters = {}) {
  const filters = baseFilters(rawFilters);
  return useQuery({
    ...KEEP_PREVIOUS,
    queryKey: reportKeys.shopSummary(filters),
    queryFn: async () => {
      const res = await api.get(`/reports/shop-summary?${buildParams(filters)}`);
      const rows = Array.isArray(res.data.data) ? res.data.data : [];
      return normalizeShopSummaryRows(rows);
    },
  });
}

export function useReportsOverview(rawFilters: ReportFilters = {}) {
  const filters = baseFilters(rawFilters);
  return useQuery({
    ...KEEP_PREVIOUS,
    queryKey: reportKeys.overview(filters),
    queryFn: async () => {
      const res = await api.get(`/reports/analytics/overview?${buildParams(filters)}`);
      return res.data.data ?? {};
    },
  });
}

export function usePoSummary(rawFilters: ReportFilters = {}) {
  const settled = useSettledTextFilters(rawFilters);
  const filters = { ...baseFilters(settled), poNumber: settled.poNumber, supplier: settled.supplier, poStatus: settled.poStatus };
  return useQuery({
    ...KEEP_PREVIOUS,
    queryKey: reportKeys.poSummary(filters),
    queryFn: async () => {
      const params = buildParams(filters);
      if (filters.poNumber) params.set('po_number', filters.poNumber);
      if (filters.supplier) params.set('supplier', filters.supplier);
      if (filters.poStatus) params.set('status', filters.poStatus);
      const res = await api.get(`/reports/po-summary?${params}`);
      return res.data.data ?? {};
    },
  });
}

export function useSalesSummary(rawFilters: ReportFilters = {}) {
  const settled = useSettledTextFilters(rawFilters);
  const filters = { ...baseFilters(settled), orderNumber: settled.orderNumber, customer: settled.customer, salesStatus: settled.salesStatus };
  return useQuery({
    ...KEEP_PREVIOUS,
    queryKey: reportKeys.salesSummary(filters),
    queryFn: async () => {
      const params = buildParams(filters);
      if (filters.orderNumber) params.set('order_number', filters.orderNumber);
      if (filters.customer) params.set('customer', filters.customer);
      if (filters.salesStatus) params.set('status', filters.salesStatus);
      const res = await api.get(`/reports/sales-summary?${params}`);
      return res.data.data ?? {};
    },
  });
}

export function useExecutiveSummary(rawFilters: ReportFilters = {}) {
  const filters = baseFilters(rawFilters);
  return useQuery({
    ...KEEP_PREVIOUS,
    queryKey: reportKeys.executiveSummary(filters),
    queryFn: async () => {
      const res = await api.get(`/reports/executive-summary?${buildParams(filters)}`);
      return res.data.data ?? {};
    },
  });
}

export function useInventoryAging(rawFilters: ReportFilters = {}) {
  const filters = { ...undatedFilters(rawFilters), agingBucket: rawFilters.agingBucket };
  return useQuery({
    ...KEEP_PREVIOUS,
    queryKey: reportKeys.inventoryAging(filters),
    queryFn: async () => {
      const params = buildParams(filters);
      if (filters.agingBucket) params.set('bucket', filters.agingBucket);
      const res = await api.get(`/reports/inventory-aging?${params}`);
      return res.data.data ?? {};
    },
  });
}

export function useRfqSummary(rawFilters: ReportFilters = {}) {
  const filters = baseFilters(rawFilters);
  return useQuery({
    ...KEEP_PREVIOUS,
    queryKey: reportKeys.rfqSummary(filters),
    queryFn: async () => {
      const res = await api.get(`/reports/rfq-summary?${buildParams(filters)}`);
      return res.data.data ?? {};
    },
  });
}

export function useSavedFilters(reportType?: string) {
  return useQuery({
    queryKey: reportKeys.savedFilters(reportType),
    queryFn: async () => {
      const params = new URLSearchParams();
      if (reportType) params.set('report_type', reportType);
      const res = await api.get(`/reports/saved-filters?${params.toString()}`);
      return Array.isArray(res.data.data) ? res.data.data : [];
    },
  });
}

export function useCreateSavedFilter() {
  return useMutation({
    mutationFn: async (payload: { reportType: string; name: string; filterJson: Record<string, unknown> }) => {
      const res = await api.post('/reports/saved-filters', payload);
      return res.data.data;
    },
  });
}

export function useDeleteSavedFilter() {
  return useOptimisticMutation({
    mutationFn: async (id: string) => {
      const res = await api.delete(`/reports/saved-filters/${id}`);
      return res.data.data;
    },
    optimistic: (id) => removeIn(reportKeys.all, id),
  });
}

export function useActionCenter(shopId?: string) {
  return useQuery({
    ...KEEP_PREVIOUS,
    queryKey: reportKeys.actionCenter(shopId),
    queryFn: () => getActionCenter({ shopId }),
  });
}

export function useDeadStockReport(filters: DeadStockFilters) {
  return useQuery({
    ...KEEP_PREVIOUS,
    queryKey: reportKeys.deadStock(filters),
    queryFn: () => getDeadStockReport(filters),
  });
}

/** Needs a store: the reorder maths runs on one store's sales. */
export function useReorderIntelligence(filters: Omit<ReorderFilters, 'shopId'> & { shopId?: string }) {
  const { shopId } = filters;
  return useQuery({
    ...KEEP_PREVIOUS,
    queryKey: reportKeys.reorder({ ...filters, shopId: shopId ?? '' }),
    queryFn: () => getReorderIntelligence({ ...filters, shopId: shopId! }),
    enabled: Boolean(shopId),
  });
}

export function useProductProfitability(filters: ProfitabilityFilters) {
  return useQuery({
    ...KEEP_PREVIOUS,
    queryKey: reportKeys.profitability(filters),
    queryFn: () => getProductProfitability(filters),
  });
}

export function useCustomerAging(filters: CustomerAgingFilters) {
  return useQuery({
    ...KEEP_PREVIOUS,
    queryKey: reportKeys.customerAging(filters),
    queryFn: () => getCustomerAging(filters),
  });
}
