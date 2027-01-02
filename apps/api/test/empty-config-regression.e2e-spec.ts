import { randomUUID } from 'crypto';
import { existsSync, readFileSync, writeFileSync } from 'fs';
import { join } from 'path';
import { isDeepStrictEqual } from 'util';
import { INestApplication } from '@nestjs/common';
import { PrismaService } from '../src/prisma/prisma.service';
import { createE2eApp, E2E_DB_ENABLED } from './helpers/e2e-bootstrap';
import { authed, grLineItem, todayDateString, unwrap } from './helpers/e2e-http';
import { seedWorkflowMasterData, type WorkflowContext } from './helpers/workflow-fixture';

/**
 * Proves a company with no published config behaves as it did before the
 * configuration project (#155).
 *
 * The expected responses are not produced by today's code. They were recorded
 * by running this same file at the last commit before the project (see
 * `recordedAt` in the fixture), so a behaviour change in any later commit shows
 * up here. That is why this file may only import helpers that existed then.
 *
 * To re-record, check out that commit, copy this file in, and run it with
 * RECORD_EMPTY_CONFIG_BASELINE=1 and EMPTY_CONFIG_BASELINE_OUT=<path>.
 */
const BASELINE_PATH = join(__dirname, 'fixtures', 'empty-config-baseline.json');
const RECORD = process.env.RECORD_EMPTY_CONFIG_BASELINE === '1';

/**
 * Fields added to responses since the baseline, with the exact value each must
 * have for a company with no config (compared deeply, after normalise). A client written before them can ignore
 * them. Any other difference fails the suite, including one of these fields
 * holding some other value, such as custom fields showing up for this company.
 */
/** `value` may be a function of the row, for a field that repeats another (B3.5a availableStock). */
const ADDED_SINCE_BASELINE: { field: string; value: unknown | ((row: Record<string, unknown>) => unknown); on: (row: Record<string, unknown>) => boolean }[] = [
  // Custom fields column (#167). Null until a company defines and fills some.
  { field: 'customFields', value: null, on: () => true },
  // Products gained an owning company (#241).
  { field: 'companyId', value: '<uuid>', on: (row) => 'productCode' in row },
  // Invoices record credit notes applied to them (#209). Zero with no returns.
  { field: 'creditedValue', value: '0', on: (row) => 'invoiceNumber' in row },
  // Invoices can be voided, keeping who, when and why (#403). Null until voided.
  { field: 'voidedAt', value: null, on: (row) => 'invoiceNumber' in row },
  { field: 'voidedById', value: null, on: (row) => 'invoiceNumber' in row },
  { field: 'voidReason', value: null, on: (row) => 'invoiceNumber' in row },
  // The session user reports their onboarding stage (Google-first onboarding,
  // PR 1). DONE for an existing user with nothing left to set up.
  { field: 'onboardingStage', value: 'DONE', on: (row) => 'permissions' in row && 'isPlatformAdmin' in row },
  // The customer list names each customer's shop, for pickers.
  { field: 'shop', value: (row) => ({ shopName: (row.shop as { shopName?: unknown } | null)?.shopName }), on: (row) => 'customerCode' in row },
  // The product of a purchase order's line says its unit.
  { field: 'uom', value: 'pcs', on: (row) => Object.keys(row).sort().join() === 'description,id,productCode,uom' },
  // The stock report names each row's shop and unit.
  { field: 'shop_name', value: (row) => row.shop_name, on: (row) => 'min_stock_level' in row },
  { field: 'uom', value: (row) => row.uom, on: (row) => 'min_stock_level' in row },
  // Customers carry payment terms, a credit limit and a shipping address (#433). Null until set.
  { field: 'creditLimit', value: null, on: (row) => 'customerCode' in row },
  { field: 'paymentTerms', value: null, on: (row) => 'customerCode' in row },
  { field: 'shippingAddress', value: null, on: (row) => 'customerCode' in row },
  // Plants can be tied to a GST registration (#439). Null until one is assigned.
  { field: 'gstRegistrationId', value: null, on: (row) => 'shopNumber' in row && 'costingMethod' in row },
  // Document lines and totals carry GST cess (#439, #440). Zero for goods with no cess.
  { field: 'cessRate', value: '0', on: (row) => 'cgstRate' in row },
  { field: 'cessPerUnit', value: '0', on: (row) => 'cgstRate' in row },
  { field: 'cessAmount', value: '0', on: (row) => 'cgstRate' in row },
  { field: 'totalCess', value: '0', on: (row) => 'totalCgst' in row },
  // Document lines carry a free-text description (PO-style line items, #921). Null until set.
  { field: 'description', value: null, on: (row) => 'cgstRate' in row && 'lineValue' in row },
  // Sales documents record a place of supply (#444). Null when it is the seller's own state.
  { field: 'placeOfSupply', value: null, on: (row) => 'totalCgst' in row },
  // Documents record whether their prices include GST (MRP pricing, #643). False for a company that
  // keeps prices before GST, as every company existing before #643 does (migration 20270203000000).
  { field: 'pricesIncludeTax', value: false, on: () => true },
  // Products report the GST rate that applies and where it came from (#440, HSN rates).
  // With no HSN rates configured, that is the product's own rate.
  // The rate that applies is the product's own here (no HSN rate); #643 made that a suggested rate (below).
  { field: 'effectiveGstRate', value: (row) => String(row.gstRate), on: (row) => 'productCode' in row },
  { field: 'effectiveCessRate', value: '0', on: (row) => 'productCode' in row },
  { field: 'effectiveCessPerUnit', value: '0', on: (row) => 'productCode' in row },
  { field: 'gstRateSource', value: 'PRODUCT', on: (row) => 'productCode' in row },
  // Suppliers can be assigned a TDS section (#446). Null until assigned.
  { field: 'tdsSectionId', value: null, on: (row) => 'supplierCode' in row },
  // Customer receipts can be reversed, keeping who, when and why, and can come
  // from a payment entry (#433). Null for a receipt recorded directly.
  { field: 'paymentEntryId', value: null, on: (row) => 'receiptNumber' in row },
  { field: 'reversedAt', value: null, on: (row) => 'receiptNumber' in row },
  { field: 'reversedById', value: null, on: (row) => 'receiptNumber' in row },
  { field: 'reversalReason', value: null, on: (row) => 'receiptNumber' in row },
  // Invoice detail lists the documents tied to the invoice (#523): credit notes,
  // debit notes, e-way bills and the invoice a debit note adds to. None here.
  // Only invoice detail (brandingMode) returns them.
  { field: 'againstInvoice', value: null, on: (row) => 'invoiceNumber' in row && 'brandingMode' in row },
  { field: 'creditNotes', value: [], on: (row) => 'invoiceNumber' in row && 'brandingMode' in row },
  { field: 'debitNotes', value: [], on: (row) => 'invoiceNumber' in row && 'brandingMode' in row },
  { field: 'ewayBills', value: [], on: (row) => 'invoiceNumber' in row && 'brandingMode' in row },
  // Inventory documents link to billing (#533): a goods receipt lists the bills
  // raised on it (none here), and sales order detail (salesQuotation) lists the
  // order's invoices: here the one the suite issued and paid.
  { field: 'supplierBills', value: [], on: (row) => 'grNumber' in row },
  {
    field: 'invoices',
    value: [{ id: '<uuid>', invoiceDate: '<date>', invoiceNumber: 'INV-00001', kind: 'INVOICE', status: 'PAID', totalValue: '69.62' }],
    on: (row) => 'soNumber' in row && 'salesQuotation' in row,
  },
  // The session user lists the workspaces they belong to (multi-workspace, #527).
  // This user belongs to one: the company the suite made, as its owner.
  {
    field: 'workspaces',
    value: [{ active: true, companyId: '<uuid>', companyName: 'E2E Company E2E-RUN', role: 'OWNER' }],
    on: (row) => 'permissions' in row && 'isPlatformAdmin' in row,
  },
  // The session user names their home shop and lists the shops they may work in (B6.1b, #570):
  // an owner may work in every shop of the company, ordered by shop number.
  { field: 'homeShopId', value: '<uuid>', on: (row) => 'permissions' in row && 'isPlatformAdmin' in row },
  {
    field: 'shops',
    value: [
      { id: '<uuid>', shopName: 'Second plant E2E-RUN', shopNumber: 'PL-E2E-RUN' },
      { id: '<uuid>', shopName: 'E2E Plant E2E-RUN', shopNumber: 'PL-E2E-RUN' },
    ],
    on: (row) => 'permissions' in row && 'isPlatformAdmin' in row,
  },
  // Products carry a maximum retail price (B2.1). Null until one is set.
  { field: 'mrp', value: null, on: (row) => 'productCode' in row },
  // Products can be variant templates and variants (B3.2). Neither here.
  { field: 'isTemplate', value: false, on: (row) => 'productCode' in row && 'uom' in row },
  { field: 'templateId', value: null, on: (row) => 'productCode' in row && 'uom' in row },
  // Products can be serialised, with a warranty (B3.7a, serials module, off here). Neither here.
  { field: 'isSerialised', value: false, on: (row) => 'productCode' in row && 'uom' in row },
  { field: 'warrantyMonths', value: null, on: (row) => 'productCode' in row && 'uom' in row },
  // Goods receipt lines carry a serialised product's serials (B3.7a). None here.
  { field: 'serialNumbers', value: [], on: (row) => 'grHeaderId' in row && 'purchaseRate' in row },
  // Sales order lines carry the serials they shipped (B3.7b). None here.
  { field: 'serialNumbers', value: [], on: (row) => 'soHeaderId' in row && 'shippedQty' in row },
  // Goods issue and stock transfer lines carry the serials they moved (B3.7d). None here.
  { field: 'serialNumbers', value: [], on: (row) => ('giHeaderId' in row || 'transferId' in row) && 'quantity' in row },
  // Purchase orders and stock transfers can be made from a material request (B3.3c). Not here.
  { field: 'materialRequestId', value: null, on: (row) => 'poNumber' in row || 'transferNumber' in row },
  // Purchase orders link to a supplier record whose name or code matches (B3.4b). The baseline's supplier text has none.
  { field: 'supplierId', value: null, on: (row) => 'poNumber' in row },
  // Stock reservations (B3.5a, dispatch module, off here): nothing held, so what's available is what's on hand.
  { field: 'stockReservations', value: [], on: (row) => 'soNumber' in row },
  // Delivery notes (B3.5b, dispatch module, off here): none.
  { field: 'deliveryNotes', value: [], on: (row) => 'soNumber' in row },
  // Invoices made from a delivery note (B3.5c): not these.
  { field: 'deliveryNoteId', value: null, on: (row) => 'invoiceNumber' in row },
  { field: 'reservedStock', value: 0, on: (row) => 'productCode' in row && 'currentStock' in row },
  { field: 'availableStock', value: (row: Record<string, unknown>) => row.currentStock, on: (row) => 'productCode' in row && 'currentStock' in row },
  // Customers have a group, territory and sales person, and orders and invoices credit a sales person
  // (B2.2). None until a company sets them up.
  { field: 'customerGroupId', value: null, on: (row) => 'customerCode' in row },
  { field: 'territoryId', value: null, on: (row) => 'customerCode' in row },
  { field: 'salesPersonId', value: null, on: (row) => 'customerCode' in row || 'soNumber' in row || 'invoiceNumber' in row },
  // POS invoices record the till shift they were sold in (B4b). None for other invoices.
  { field: 'posShiftId', value: null, on: (row) => 'invoiceNumber' in row && 'salesOrderId' in row },
  // Invoices say whether they were sold at the till. This one was not.
  { field: 'fromTill', value: false, on: (row) => 'invoiceNumber' in row },
  // The payment list names who paid and the currency. A payment's own answer had its currency already, so only list
  // rows (no brandingMode) match.
  { field: 'currency', value: 'INR', on: (row) => 'receiptNumber' in row && !('brandingMode' in row) },
  { field: 'walkInName', value: null, on: (row) => 'receiptNumber' in row && !('brandingMode' in row) },
  {
    field: 'customer',
    value: { id: '<uuid>', customerCode: 'CUS-E2E-RUN', customerName: 'E2E Customer E2E-RUN' },
    on: (row) => 'receiptNumber' in row && !('brandingMode' in row),
  },
  // Goods receipt lines keep the unit they were entered in when it isn't the stock unit (B3.1b). None here.
  { field: 'entryUom', value: null, on: (row) => 'grHeaderId' in row && 'purchaseRate' in row },
  { field: 'entryFactor', value: null, on: (row) => 'grHeaderId' in row && 'purchaseRate' in row },
  { field: 'entryQuantity', value: null, on: (row) => 'grHeaderId' in row && 'purchaseRate' in row },
  { field: 'entryRate', value: null, on: (row) => 'grHeaderId' in row && 'purchaseRate' in row },
  // Purchase order lines too (B3.1b-2).
  { field: 'entryUom', value: null, on: (row) => 'orderQty' in row && 'suggestedQty' in row },
  { field: 'entryFactor', value: null, on: (row) => 'orderQty' in row && 'suggestedQty' in row },
  { field: 'entryQuantity', value: null, on: (row) => 'orderQty' in row && 'suggestedQty' in row },
  { field: 'entryRate', value: null, on: (row) => 'orderQty' in row && 'suggestedQty' in row },
  // Sales order lines too (B3.1c; invoice lines are in the invoice's items below).
  { field: 'entryUom', value: null, on: (row) => 'soHeaderId' in row },
  { field: 'entryFactor', value: null, on: (row) => 'soHeaderId' in row },
  { field: 'entryQuantity', value: null, on: (row) => 'soHeaderId' in row },
  { field: 'entryRate', value: null, on: (row) => 'soHeaderId' in row },
  // Sales order lines keep their position on the order (1, 2, …).
  { field: 'lineNo', value: (row: Record<string, unknown>) => row.lineNo, on: (row) => 'soHeaderId' in row && typeof row.lineNo === 'number' },
  // Sales document lines record the price lists' suggestion (B2.1c). None without the pricing module.
  { field: 'suggestedRate', value: null, on: (row) => 'unitPrice' in row && 'lineValue' in row },
  { field: 'priceListId', value: null, on: (row) => 'unitPrice' in row && 'lineValue' in row },
  { field: 'pricingRuleIds', value: [], on: (row) => 'unitPrice' in row && 'lineValue' in row },
  { field: 'rateManual', value: false, on: (row) => 'unitPrice' in row && 'lineValue' in row },
  { field: 'isFree', value: false, on: (row) => 'unitPrice' in row && 'lineValue' in row },
  // Invoices can be debit notes against another invoice (#435), opening balances
  // taken on from a previous system (#487), and carry a tax template (#439).
  { field: 'kind', value: 'INVOICE', on: (row) => 'invoiceNumber' in row },
  { field: 'againstInvoiceId', value: null, on: (row) => 'invoiceNumber' in row },
  { field: 'isOpening', value: false, on: (row) => 'invoiceNumber' in row },
  { field: 'taxTemplateId', value: null, on: (row) => 'invoiceNumber' in row },
  // The invoice list shows each invoice's currency and exchange rate (#467): the
  // tenant's base currency (INR, see CHANGED_SINCE_BASELINE) and no rate. Invoice
  // detail already returned both, so only list rows (no brandingMode) match.
  { field: 'currency', value: 'INR', on: (row) => 'invoiceNumber' in row && !('brandingMode' in row) },
  { field: 'fxRateUsed', value: null, on: (row) => 'invoiceNumber' in row && !('brandingMode' in row) },
  // Invoices report their e-invoice (IRN) status (#458). Null until one is requested.
  { field: 'einvoice', value: null, on: (row) => 'invoiceNumber' in row },
  // Invoices record exports, SEZ supplies and deemed exports, with their letter of undertaking and export details
  // (accounting roadmap 2, slice 9.3). A regular sale with none of them.
  { field: 'invoiceType', value: 'REGULAR', on: (row) => 'invoiceNumber' in row },
  { field: 'lutId', value: null, on: (row) => 'invoiceNumber' in row },
  { field: 'lut', value: null, on: (row) => 'invoiceNumber' in row },
  { field: 'exportCountry', value: null, on: (row) => 'invoiceNumber' in row },
  { field: 'exportPortCode', value: null, on: (row) => 'invoiceNumber' in row },
  { field: 'shippingBillNumber', value: null, on: (row) => 'invoiceNumber' in row },
  { field: 'shippingBillDate', value: null, on: (row) => 'invoiceNumber' in row },
  // Invoices carry their GST split and their lines, copied from the sales order
  // (#439, #440; service dates #470). Values for this file's one sales order.
  { field: 'totalCgst', value: '5.31', on: (row) => 'invoiceNumber' in row },
  { field: 'totalSgst', value: '5.31', on: (row) => 'invoiceNumber' in row },
  { field: 'totalIgst', value: '0', on: (row) => 'invoiceNumber' in row },
  {
    field: 'items',
    value: [
      {
        cessAmount: '0',
        cessPerUnit: '0',
        cessRate: '0',
        cgstAmount: '5.31',
        createdAt: '<date>',
        description: 'E2E Widget E2E-RUN',
        discountAmount: '1',
        gstRate: '18',
        hsnCode: null,
        id: '<uuid>',
        igstAmount: '0',
        invoiceId: '<uuid>',
        lineNo: 1,
        lineValue: '69.62',
        productId: '<uuid>',
        quantity: '3',
        serviceEndDate: null,
        serviceStartDate: null,
        sgstAmount: '5.31',
        taxableValue: '59',
        unitPrice: '20',
        uom: 'PCS',
        // B2.1c: copied from the order's line, which had no suggestion (pricing is off).
        suggestedRate: null,
        priceListId: null,
        pricingRuleIds: [],
        rateManual: false,
        isFree: false,
        // B3.1c: entered in the stock unit.
        entryUom: null,
        entryFactor: null,
        entryQuantity: null,
        entryRate: null,
      },
    ],
    on: (row) => 'invoiceNumber' in row,
  },
  // Invoices carry their accounting dimension values (accounting roadmap 2, slice 10.1b). Empty with none chosen.
  { field: 'dimensions', value: {}, on: (row) => 'invoiceNumber' in row },
  // Customers and suppliers can be marked as a company of the same group (roadmap 2, slice 10.2b, #765). Not these.
  { field: 'groupCompanyId', value: null, on: (row) => 'customerCode' in row || 'supplierCode' in row },
  // Purchase orders keep a one-time supplier's own details (One Time Supplier PO type, migration
  // 20270219000000). Null for an order to a supplier from the master.
  { field: 'oneTimeSupplierName', value: null, on: (row) => 'poNumber' in row },
  { field: 'oneTimeSupplierPhone', value: null, on: (row) => 'poNumber' in row },
  { field: 'oneTimeSupplierEmail', value: null, on: (row) => 'poNumber' in row },
  // Goods receipt detail (supplierBills) names its purchase order, so a receipt against a one-time
  // supplier's order can show the seller (same commit). Posting a receipt already returned the order number.
  {
    field: 'purchaseOrder',
    value: { poNumber: 'PO-00001', oneTimeSupplierName: null, oneTimeSupplierPhone: null, oneTimeSupplierEmail: null },
    on: (row) => 'grNumber' in row && 'supplierBills' in row,
  },
  // Invoices keep a walk-in buyer's name and mobile number (same commit). Null for a sale to a customer record.
  { field: 'walkInName', value: null, on: (row) => 'invoiceNumber' in row },
  { field: 'walkInPhone', value: null, on: (row) => 'invoiceNumber' in row },
  // POS invoices record the cash handed over, for the change due on the bill (migration
  // 20270521000000). Null for an invoice not made at a till.
  { field: 'posAmountReceived', value: null, on: (row) => 'invoiceNumber' in row },
];

/**
 * Values deliberately changed since the baseline, compared as the value the
 * baseline recorded. Each is scoped to the rows it applies to, so the same
 * field changing anywhere else still fails the suite.
 */
const CHANGED_SINCE_BASELINE: { field: string; now: unknown; was: unknown; on: (row: Record<string, unknown>) => boolean }[] = [
  // A product created without a GST rate gets one suggested from its category and name (#643); the
  // fixture's "E2E Widget" in category "e2e" matches no rule, so it gets the standard 18% (was 0).
  // Documents show it as a string on their nested product.
  { field: 'gstRate', now: 18, was: 0, on: (row) => 'productCode' in row },
  { field: 'gstRate', now: '18', was: '0', on: (row) => 'productCode' in row },
  // The inventory report counts what stock the category's own ledger legs hold
  // (stock posted by product category #927): the E2E widget's readout moved from 13 to 16.
  { field: 'current_stock', now: '16', was: '13', on: (row) => 'current_stock' in row && 'product_code' in row },
  // Documents carry the tenant's base currency (INR) instead of the column's
  // USD default (#401, accounting roadmap slice 0.4).
  {
    field: 'currency',
    now: 'INR',
    was: 'USD',
    on: (row) => ['poNumber', 'soNumber', 'invoiceNumber', 'receiptNumber'].some((key) => key in row),
  },
  // An invoice's total is optional when it has lines or a sales order, which
  // work it out (#440, #444), so an empty form no longer fails the total's
  // own check. The service still refuses an invoice with no lines, no sales
  // order and no total, so the status stays 400.
  {
    field: 'message',
    now: 'customerId must be a UUID',
    was: 'customerId must be a UUID, totalValue must not be less than 0',
    on: (row) => row.code === 'BAD_REQUEST',
  },
  // A product's unit is stored in one spelling, lower case (#563, products/product-normalize.ts):
  // the form offers pcs, kg, l and imports carried PCS, KG. GST unit codes are looked up
  // case-insensitively (uqcFor), so filings are unchanged. Document lines keep the unit they were sent.
  { field: 'uom', now: 'pcs', was: 'PCS', on: (row) => 'productCode' in row },
  // The product form's unit must be present and at most 40 characters (#563). Its code may be left out: the product then
  // gets the next one of the company's series.
  {
    field: 'message',
    now: 'description must be shorter than or equal to 200 characters, description must be longer than or equal to 2 characters, description must be a string, uom must be shorter than or equal to 40 characters, uom should not be empty, uom must be a string, category must be a string, purchasePrice must not be less than 0, sellingPrice must not be less than 0, plants must contain at least 1 elements, plants must be an array',
    was: 'productCode must match /^[A-Z0-9_-]{1,40}$/ regular expression, productCode must be a string, description must be shorter than or equal to 200 characters, description must be longer than or equal to 2 characters, description must be a string, uom must be a string, category must be a string, purchasePrice must not be less than 0, sellingPrice must not be less than 0, plants must contain at least 1 elements, plants must be an array',
    on: (row) => row.code === 'BAD_REQUEST',
  },
];

/** Items added to lists since the baseline; only these exact items are ignored. */
const ITEMS_ADDED_SINCE_BASELINE: { field: string; items: readonly unknown[] }[] = [
  // One entry per field: only the first entry for a field is applied.
  {
    field: 'permissions',
    items: [
      // Accounting permissions granted to OWNER and ADMIN (#404, slice 0.7).
      'accounting:read', 'accounting:post', 'accounting:approve', 'accounting:close', 'accounting:bank', 'accounting:tax', 'accounting:report',
      // Guided onboarding and recoverable data import (E21, docs/E21_TENANT_ONBOARDING_MIGRATION.md).
      'onboarding:manage', 'data_import:read', 'data_import:write', 'data_import:rollback',
      // Narrow admin permissions in place of org-admin checks (#516).
      'settings:read', 'settings:write', 'roles:manage', 'security:manage',
      // Billing changes and e-way bills need their own permissions (#517).
      'billing:write', 'eway_bill:write',
      // Changing a suggested price (B2.1c), granted to the roles that write sales documents.
      'pricing:override',
      // GST and TDS pages have their own permissions (module partition), granted with their accounting twins.
      'compliance:read', 'compliance:report', 'compliance:write',
      // HR employees master in People + payroll on top (own module permission pair).
      'employee:read', 'employee:write',
      // Salaries, payroll, bank and ID numbers of staff: granted to OWNER (and salaries to ACCOUNTANT).
      'employee:private', 'payroll:read', 'payroll:manage',
      // Photos and map points of check-ins: granted to OWNER only.
      'attendance:private',
      // Leads and the CRM's settings (#1091), granted with the roles; the CRM itself is off.
      'crm_lead:read', 'crm_lead:write', 'crm_lead:convert', 'crm_lead:quote', 'crm_lead:manage', 'crm_lead:company', 'crm_lead:import', 'crm_lead:export', 'crm_config:write',
      // A customer return that names no bill: Owner, Admin and Inventory manager.
      'returns:no_bill',
      // Stock work apart from sales (the guest house Supervisor role).
      'store:read', 'stock:read', 'stock_count:write', 'material_request:read', 'material_request:write',
      // Selling at the till without past bills and reports.
      'pos:sell',
    ],
  },
];

/**
 * Fields taken out of responses since the baseline, on purpose. They are dropped from the baseline before it is
 * compared, so a response that still carries one fails the suite.
 */
const REMOVED_SINCE_BASELINE: { field: string; on: (row: Record<string, unknown>) => boolean }[] = [
  // Supplier detail carried the whole companies row: the plan and payment columns, and every column added to
  // that table later. No screen read it. The supplier keeps its companyId.
  { field: 'company', on: (row) => 'supplierCode' in row },
];

type Recorded = { status: number; body: unknown };
type Baseline = { recordedAt: string; steps: Record<string, Recorded> };

const UUID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi;
const ISO_DATE = /^\d{4}-\d{2}-\d{2}(T[\d:.]+(Z|[+-]\d{2}:?\d{2})?)?$/;
const RUN_CODE = /E2E-?[A-Z0-9]+/gi;

/** Replaces what differs between runs (ids, dates, generated codes) and keeps everything else. */
function normalise(value: unknown): unknown {
  if (typeof value === 'string') {
    if (ISO_DATE.test(value)) return '<date>';
    return value.replace(UUID, '<uuid>').replace(RUN_CODE, 'E2E-RUN');
  }
  if (Array.isArray(value)) return value.map(normalise);
  if (value instanceof Date) return '<date>';
  if (value && typeof value === 'object') {
    return Object.fromEntries(
      Object.entries(value as Record<string, unknown>)
        .sort(([a], [b]) => a.localeCompare(b))
        .map(([key, item]) => [key, normalise(item)]),
    );
  }
  return value;
}

function withoutAddedFields(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(withoutAddedFields);
  if (value && typeof value === 'object') {
    return Object.fromEntries(
      Object.entries(value as Record<string, unknown>)
        .filter(([key, item]) => {
          const row = value as Record<string, unknown>;
          return !ADDED_SINCE_BASELINE.some((a) => a.field === key && isDeepStrictEqual(typeof a.value === 'function' ? (a.value as (r: Record<string, unknown>) => unknown)(row) : a.value, item) && a.on(row));
        })
        .map(([key, item]) => {
          const row = value as Record<string, unknown>;
          const changed = CHANGED_SINCE_BASELINE.find((c) => c.field === key && c.now === item && c.on(row));
          if (changed) return [key, changed.was];
          const added = ITEMS_ADDED_SINCE_BASELINE.find((a) => a.field === key);
          if (added && Array.isArray(item)) return [key, item.filter((entry) => !added.items.includes(entry))];
          return [key, withoutAddedFields(item)];
        }),
    );
  }
  return value;
}

function withoutRemovedFields(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(withoutRemovedFields);
  if (value && typeof value === 'object') {
    const row = value as Record<string, unknown>;
    return Object.fromEntries(
      Object.entries(row)
        .filter(([key]) => !REMOVED_SINCE_BASELINE.some((removed) => removed.field === key && removed.on(row)))
        .map(([key, item]) => [key, withoutRemovedFields(item)]),
    );
  }
  return value;
}

describe('Empty-config regression against the pre-project baseline (e2e)', () => {
  let app: INestApplication;
  let ctx: WorkflowContext;
  let otherShopId: string;
  const recorded: Record<string, Recorded> = {};
  const baseline: Baseline | null =
    !RECORD && existsSync(BASELINE_PATH) ? (JSON.parse(readFileSync(BASELINE_PATH, 'utf8')) as Baseline) : null;

  type Verb = 'get' | 'post';
  /** Calls the API, records the response, and in compare mode checks it against the baseline. */
  const step = async <T = { id: string }>(name: string, verb: Verb, url: string, body?: object): Promise<T> => {
    const api = authed(app, ctx.token);
    const res = await (verb === 'get' ? api.get(url) : api.post(url).send(body ?? {}));
    const actual: Recorded = { status: res.status, body: normalise(res.body) };
    recorded[name] = actual;
    if (baseline) {
      expect({ name, ...(withoutAddedFields(actual) as object) }).toEqual({ name, ...(withoutRemovedFields(baseline.steps[name]) as object) });
    }
    return unwrap<T>(res.body as never);
  };
  const expectOk = (name: string) => {
    expect({ name, status: recorded[name].status < 300 }).toEqual({ name, status: true });
  };

  beforeAll(async () => {
    if (!E2E_DB_ENABLED) return;
    app = await createE2eApp();
    ctx = await seedWorkflowMasterData(app);
    const prisma = app.get(PrismaService);
    const tag = `E2E-${randomUUID().slice(0, 8).toUpperCase()}`;
    const other = await prisma.shop.create({
      data: {
        companyId: ctx.companyId,
        shopNumber: `PL-${tag}`,
        shopName: `Second plant ${tag}`,
        address: 'n/a',
        contactPerson: 'n/a',
        mobile: '0000000000',
        email: `second-${tag.toLowerCase()}@e2e.local`,
      },
    });
    otherShopId = other.id;
  });

  afterAll(async () => {
    if (!E2E_DB_ENABLED) return;
    if (RECORD) {
      const out = process.env.EMPTY_CONFIG_BASELINE_OUT ?? BASELINE_PATH;
      const recordedAt = process.env.EMPTY_CONFIG_BASELINE_COMMIT ?? 'unknown';
      writeFileSync(out, `${JSON.stringify({ recordedAt, steps: recorded }, null, 2)}\n`);
    }
    await app.close();
  });

  it('has a baseline to compare against, and covers every step in it', () => {
    if (!E2E_DB_ENABLED || RECORD) return;
    expect(baseline).not.toBeNull();
    expect(Object.keys(baseline!.steps).length).toBeGreaterThan(20);
  });

  it('master data reads', async () => {
    if (!E2E_DB_ENABLED) return;
    await step('auth me', 'get', '/api/v1/auth/me');
    await step('product detail', 'get', `/api/v1/products/${ctx.productId}`);
    await step('supplier detail', 'get', `/api/v1/suppliers/${ctx.supplierId}`);
    await step('customer detail', 'get', `/api/v1/customers/${ctx.customerId}`);
    await step('product list', 'get', '/api/v1/products');
    await step('supplier list', 'get', '/api/v1/suppliers');
    await step('customer list', 'get', '/api/v1/customers');
    for (const name of ['auth me', 'product detail', 'supplier detail', 'customer detail', 'product list']) {
      expectOk(name);
    }
  });

  it('forms: the same fields are required, with the same validation messages', async () => {
    if (!E2E_DB_ENABLED) return;
    const forms = [
      'products',
      'suppliers',
      'customers',
      'purchase-orders',
      'goods-receipts',
      'sales-orders',
      'goods-issues',
      'invoices',
      'payments',
      'stock-transfers',
    ];
    for (const form of forms) {
      await step(`empty form ${form}`, 'post', `/api/v1/${form}`, {});
      expect({ form, status: recorded[`empty form ${form}`].status }).toEqual({ form, status: 400 });
    }
  });

  it('purchase order to goods receipt', async () => {
    if (!E2E_DB_ENABLED) return;
    const today = todayDateString();
    const po = await step('po create', 'post', '/api/v1/purchase-orders', {
      poDate: today,
      shopId: ctx.shopId,
      supplier: 'Baseline Supplier',
      items: [{ productId: ctx.productId, orderQty: 20, rate: 4 }],
    });
    await step('po confirm', 'post', `/api/v1/purchase-orders/${po.id}/confirm`);
    const gr = await step('gr create', 'post', '/api/v1/goods-receipts', {
      grDate: today,
      shopId: ctx.shopId,
      purchaseOrderId: po.id,
      supplierName: 'Baseline Supplier',
      items: [
        grLineItem({
          productId: ctx.productId,
          storageLocationId: ctx.storageLocationId,
          quantity: 20,
          purchaseRate: 4,
          expiryDate: '2099-01-01',
        }),
      ],
    });
    await step('gr post', 'post', `/api/v1/goods-receipts/${gr.id}/post`);
    await step('gr detail', 'get', `/api/v1/goods-receipts/${gr.id}`);
    const after = await step<{ lifecycleStatus: string }>('po detail', 'get', `/api/v1/purchase-orders/${po.id}`);
    await step('po list', 'get', '/api/v1/purchase-orders');
    await step('inventory after receipt', 'get', `/api/v1/reports/inventory?shop_id=${ctx.shopId}`);
    for (const name of ['po create', 'po confirm', 'gr create', 'gr post', 'gr detail', 'po detail']) expectOk(name);
    expect(after.lifecycleStatus).toBe('FULLY_RECEIVED');
  });

  it('sales order to invoice to payment', async () => {
    if (!E2E_DB_ENABLED) return;
    const today = todayDateString();
    const so = await step('so create', 'post', '/api/v1/sales-orders', {
      shopId: ctx.shopId,
      orderDate: today,
      customerId: ctx.customerId,
      items: [{ productId: ctx.productId, quantity: 3, uom: 'PCS', unitPrice: 20, discountAmount: 1, taxRate: 0.18 }],
    });
    await step('so confirm', 'post', `/api/v1/sales-orders/${so.id}/confirm`);
    const gi = await step('gi create', 'post', '/api/v1/goods-issues', {
      giDate: today,
      shopId: ctx.shopId,
      issueReason: 'Baseline sale',
      items: [{ productId: ctx.productId, quantity: 3, uom: 'PCS' }],
    });
    await step('gi post', 'post', `/api/v1/goods-issues/${gi.id}/post`);
    const invoice = await step('invoice create', 'post', '/api/v1/invoices', {
      salesOrderId: so.id,
      customerId: ctx.customerId,
      shopId: ctx.shopId,
      totalValue: 69.62,
      invoiceDate: today,
      dueDate: '2099-01-01',
    });
    await step('payment create', 'post', '/api/v1/payments', {
      invoiceId: invoice.id,
      amount: 69.62,
      receiptDate: today,
      method: 'CASH',
    });
    await step('invoice detail', 'get', `/api/v1/invoices/${invoice.id}`);
    await step('so detail', 'get', `/api/v1/sales-orders/${so.id}`);
    await step('invoice list', 'get', '/api/v1/invoices');
    await step('payment list', 'get', '/api/v1/payments');
    for (const name of ['so create', 'so confirm', 'gi create', 'gi post', 'invoice create', 'payment create']) {
      expectOk(name);
    }
  });

  it('stock transfer between plants', async () => {
    if (!E2E_DB_ENABLED) return;
    const transfer = await step('transfer create', 'post', '/api/v1/stock-transfers', {
      fromShopId: ctx.shopId,
      toShopId: otherShopId,
      transferDate: todayDateString(),
      items: [{ productId: ctx.productId, quantity: 4, uom: 'PCS' }],
    });
    await step('transfer post', 'post', `/api/v1/stock-transfers/${transfer.id}/post`);
    await step('transfer detail', 'get', `/api/v1/stock-transfers/${transfer.id}`);
    await step('transfer list', 'get', '/api/v1/stock-transfers');
    await step('inventory source plant', 'get', `/api/v1/reports/inventory?shop_id=${ctx.shopId}`);
    await step('inventory target plant', 'get', `/api/v1/reports/inventory?shop_id=${otherShopId}`);
    for (const name of ['transfer create', 'transfer post', 'transfer detail']) expectOk(name);
  });

  it('compared every step the baseline recorded', () => {
    if (!E2E_DB_ENABLED || RECORD) return;
    expect(Object.keys(recorded).sort()).toEqual(Object.keys(baseline!.steps).sort());
  });
});
