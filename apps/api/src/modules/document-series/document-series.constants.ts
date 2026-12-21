import { DocumentSeriesRestart } from '@prisma/client';

export type DocumentSeriesModuleDef = {
  docType: string;
  moduleLabel: string;
  defaultPrefix: string;
  defaultStartingNumber: number;
  defaultPadWidth: number;
  defaultRestartPeriod: DocumentSeriesRestart;
  shopScoped: boolean;
  defaultUseCategoryPrefix?: boolean;
};

export const DOCUMENT_SERIES_MODULES: DocumentSeriesModuleDef[] = [
  {
    docType: 'PRD',
    moduleLabel: 'Products',
    defaultPrefix: 'PRD',
    defaultStartingNumber: 1,
    defaultPadWidth: 5,
    defaultRestartPeriod: DocumentSeriesRestart.NONE,
    shopScoped: false,
    defaultUseCategoryPrefix: true,
  },
  {
    docType: 'CUS',
    moduleLabel: 'Customers',
    defaultPrefix: 'CUS',
    defaultStartingNumber: 1,
    defaultPadWidth: 5,
    defaultRestartPeriod: DocumentSeriesRestart.NONE,
    shopScoped: false,
  },
  {
    docType: 'RFQ',
    moduleLabel: 'RFQ',
    defaultPrefix: 'RFQ',
    defaultStartingNumber: 1,
    defaultPadWidth: 5,
    defaultRestartPeriod: DocumentSeriesRestart.NONE,
    shopScoped: false,
  },
  {
    docType: 'QUO',
    moduleLabel: 'Supplier Quotation',
    defaultPrefix: 'QUO',
    defaultStartingNumber: 1,
    defaultPadWidth: 5,
    defaultRestartPeriod: DocumentSeriesRestart.NONE,
    shopScoped: false,
  },
  {
    docType: 'CT',
    moduleLabel: 'Contracts',
    defaultPrefix: 'CT',
    defaultStartingNumber: 1,
    defaultPadWidth: 5,
    defaultRestartPeriod: DocumentSeriesRestart.NONE,
    shopScoped: false,
  },
  {
    docType: 'PO',
    moduleLabel: 'Purchase Order',
    defaultPrefix: 'PO',
    defaultStartingNumber: 1,
    defaultPadWidth: 5,
    defaultRestartPeriod: DocumentSeriesRestart.NONE,
    shopScoped: false,
  },
  {
    docType: 'GR',
    moduleLabel: 'Goods Receipt',
    defaultPrefix: 'GR',
    defaultStartingNumber: 1,
    defaultPadWidth: 5,
    defaultRestartPeriod: DocumentSeriesRestart.NONE,
    shopScoped: false,
  },
  {
    docType: 'CRT',
    moduleLabel: 'Goods Return (Customer)',
    defaultPrefix: 'CRT',
    defaultStartingNumber: 1,
    defaultPadWidth: 5,
    defaultRestartPeriod: DocumentSeriesRestart.NONE,
    shopScoped: false,
  },
  {
    docType: 'SRT',
    moduleLabel: 'Goods Return (Supplier)',
    defaultPrefix: 'RMO',
    defaultStartingNumber: 1,
    defaultPadWidth: 5,
    defaultRestartPeriod: DocumentSeriesRestart.NONE,
    shopScoped: false,
  },
  {
    docType: 'SQT',
    moduleLabel: 'Sales Quotation',
    defaultPrefix: 'QT',
    defaultStartingNumber: 1,
    defaultPadWidth: 5,
    defaultRestartPeriod: DocumentSeriesRestart.NONE,
    shopScoped: false,
  },
  {
    docType: 'SO',
    moduleLabel: 'Sales Order',
    defaultPrefix: 'SO',
    defaultStartingNumber: 1,
    defaultPadWidth: 5,
    defaultRestartPeriod: DocumentSeriesRestart.NONE,
    shopScoped: false,
  },
  {
    docType: 'GI',
    moduleLabel: 'Goods Issue',
    defaultPrefix: 'GI',
    defaultStartingNumber: 1,
    defaultPadWidth: 5,
    defaultRestartPeriod: DocumentSeriesRestart.NONE,
    shopScoped: false,
  },
  {
    docType: 'GIR',
    moduleLabel: 'Goods Issue Return',
    defaultPrefix: 'GIR',
    defaultStartingNumber: 1,
    defaultPadWidth: 5,
    defaultRestartPeriod: DocumentSeriesRestart.NONE,
    shopScoped: false,
  },
  {
    docType: 'SC',
    moduleLabel: 'Stock Count',
    defaultPrefix: 'SC',
    defaultStartingNumber: 1,
    defaultPadWidth: 5,
    defaultRestartPeriod: DocumentSeriesRestart.NONE,
    shopScoped: false,
  },
  {
    docType: 'INV',
    moduleLabel: 'Invoice',
    defaultPrefix: 'INV',
    defaultStartingNumber: 1,
    defaultPadWidth: 5,
    defaultRestartPeriod: DocumentSeriesRestart.NONE,
    shopScoped: false,
  },
  {
    docType: 'RCPT',
    moduleLabel: 'Payment Receipt',
    defaultPrefix: 'RCPT',
    defaultStartingNumber: 1,
    defaultPadWidth: 5,
    defaultRestartPeriod: DocumentSeriesRestart.NONE,
    shopScoped: false,
  },
  {
    docType: 'CN',
    moduleLabel: 'Credit Note',
    defaultPrefix: 'CN',
    defaultStartingNumber: 1,
    defaultPadWidth: 5,
    defaultRestartPeriod: DocumentSeriesRestart.NONE,
    shopScoped: false,
  },
  {
    docType: 'DM',
    moduleLabel: 'Damaged Stock',
    defaultPrefix: 'DM',
    defaultStartingNumber: 1,
    defaultPadWidth: 5,
    defaultRestartPeriod: DocumentSeriesRestart.NONE,
    shopScoped: false,
  },
  {
    // Stocktake count sessions (StocktakeService numbers them as STC).
    docType: 'STC',
    moduleLabel: 'Stocktake',
    defaultPrefix: 'STC',
    defaultStartingNumber: 1,
    defaultPadWidth: 5,
    defaultRestartPeriod: DocumentSeriesRestart.NONE,
    shopScoped: false,
  },
  {
    // B3.5b: delivery notes (DeliveryNotesService numbers them as DLV; DN is debit notes).
    docType: 'DLV',
    moduleLabel: 'Delivery Note',
    defaultPrefix: 'DLV',
    defaultStartingNumber: 1,
    defaultPadWidth: 5,
    defaultRestartPeriod: DocumentSeriesRestart.NONE,
    shopScoped: false,
  },
  {
    // B3.4a: landed cost vouchers (LandedCostService numbers them as LCV).
    docType: 'LCV',
    moduleLabel: 'Landed Cost Voucher',
    defaultPrefix: 'LCV',
    defaultStartingNumber: 1,
    defaultPadWidth: 5,
    defaultRestartPeriod: DocumentSeriesRestart.NONE,
    shopScoped: false,
  },
  {
    // B3.3: material requests (MaterialRequestsService numbers them as MR).
    docType: 'MR',
    moduleLabel: 'Material Request',
    defaultPrefix: 'MR',
    defaultStartingNumber: 1,
    defaultPadWidth: 5,
    defaultRestartPeriod: DocumentSeriesRestart.NONE,
    shopScoped: false,
  },
  {
    docType: 'SBILL',
    moduleLabel: 'Supplier Bill',
    defaultPrefix: 'SBILL',
    defaultStartingNumber: 1,
    defaultPadWidth: 5,
    defaultRestartPeriod: DocumentSeriesRestart.NONE,
    shopScoped: false,
  },
  {
    docType: 'SPAY',
    moduleLabel: 'Supplier Payment',
    defaultPrefix: 'SPAY',
    defaultStartingNumber: 1,
    defaultPadWidth: 5,
    defaultRestartPeriod: DocumentSeriesRestart.NONE,
    shopScoped: false,
  },
  {
    // Journal entries restart with each financial year: JV-2026-27-00001.
    docType: 'JV',
    moduleLabel: 'Journal Entry',
    defaultPrefix: 'JV',
    defaultStartingNumber: 1,
    defaultPadWidth: 5,
    defaultRestartPeriod: DocumentSeriesRestart.FISCAL_YEAR,
    shopScoped: false,
  },
  {
    // Debit notes: further charges on an earlier invoice (invoices of kind DEBIT_NOTE).
    docType: 'DN',
    moduleLabel: 'Debit Note',
    defaultPrefix: 'DN',
    defaultStartingNumber: 1,
    defaultPadWidth: 5,
    defaultRestartPeriod: DocumentSeriesRestart.NONE,
    shopScoped: false,
  },
  {
    // Payment entries (money received or paid, allocated to invoices and bills) restart each financial year.
    docType: 'PE',
    moduleLabel: 'Payment Entry',
    defaultPrefix: 'PE',
    defaultStartingNumber: 1,
    defaultPadWidth: 5,
    defaultRestartPeriod: DocumentSeriesRestart.FISCAL_YEAR,
    shopScoped: false,
  },
  {
    // Payment orders (supplier bills paid in one go) restart each financial year.
    docType: 'PORD',
    moduleLabel: 'Payment Order',
    defaultPrefix: 'PORD',
    defaultStartingNumber: 1,
    defaultPadWidth: 5,
    defaultRestartPeriod: DocumentSeriesRestart.FISCAL_YEAR,
    shopScoped: false,
  },
  {
    // Fixed assets keep one running number for the company: FA-00001.
    docType: 'FA',
    moduleLabel: 'Fixed Asset',
    defaultPrefix: 'FA',
    defaultStartingNumber: 1,
    defaultPadWidth: 5,
    defaultRestartPeriod: DocumentSeriesRestart.NONE,
    shopScoped: false,
  },
  {
    // Customer subscriptions keep one running number for the company: CSUB-00001.
    docType: 'CSUB',
    moduleLabel: 'Customer Subscription',
    defaultPrefix: 'CSUB',
    defaultStartingNumber: 1,
    defaultPadWidth: 5,
    defaultRestartPeriod: DocumentSeriesRestart.NONE,
    shopScoped: false,
  },
  {
    // Employee numbers keep one running number for the company: EMP-00001.
    docType: 'EMP',
    moduleLabel: 'Employees',
    defaultPrefix: 'EMP',
    defaultStartingNumber: 1,
    defaultPadWidth: 5,
    defaultRestartPeriod: DocumentSeriesRestart.NONE,
    shopScoped: false,
  },
  {
    // Invoice discountings keep one running number for the company: INVD-00001.
    docType: 'INVD',
    moduleLabel: 'Invoice Discounting',
    defaultPrefix: 'INVD',
    defaultStartingNumber: 1,
    defaultPadWidth: 5,
    defaultRestartPeriod: DocumentSeriesRestart.NONE,
    shopScoped: false,
  },
  {
    // Stock transfers number via nextShopScopedNumber, so the prefix carries
    // the source shop number (ST-<shopNumber>-…) — hence shopScoped: true.
    docType: 'ST',
    moduleLabel: 'Stock Transfer',
    defaultPrefix: 'ST',
    defaultStartingNumber: 1,
    defaultPadWidth: 5,
    defaultRestartPeriod: DocumentSeriesRestart.NONE,
    shopScoped: true,
  },
];

export const DOCUMENT_SERIES_MODULE_BY_TYPE = new Map(
  DOCUMENT_SERIES_MODULES.map((module) => [module.docType, module]),
);

export function getBuiltInSeriesDefault(docType: string): DocumentSeriesModuleDef | undefined {
  return DOCUMENT_SERIES_MODULE_BY_TYPE.get(docType);
}
