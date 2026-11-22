import { GlAccountType, GlRootType } from '@prisma/client';
import type { ChartTemplate } from './chart-template';

const { ASSET, LIABILITY, EQUITY, INCOME, EXPENSE } = GlRootType;
const T = GlAccountType;

/**
 * Standard chart of accounts for an Indian company under GST, modelled on the
 * India chart ERPNext ships (Application of Funds / Source of Funds layout,
 * GST input and output ledgers, TDS, perpetual-inventory stock accounts).
 *
 * Codes: 1xxx assets, 2xxx liabilities, 3xxx equity, 4xxx income, 5xxx expenses.
 * `key` is a stable name later slices map default accounts to (e.g. the
 * receivable control account is `debtors`); companies may rename the account.
 */
export const INDIA_STANDARD_CHART: ChartTemplate = {
  key: 'INDIA_STANDARD',
  label: 'India - standard (GST)',
  roots: [
    {
      code: '1000', name: 'Application of Funds (Assets)', rootType: ASSET, group: true,
      children: [
        {
          code: '1100', name: 'Current Assets', group: true,
          children: [
            { code: '1110', name: 'Accounts Receivable', group: true, children: [
              { code: '1111', name: 'Debtors', key: 'debtors', type: T.RECEIVABLE },
            ] },
            { code: '1120', name: 'Bank Accounts', group: true, type: T.BANK, key: 'bank_accounts' },
            { code: '1130', name: 'Cash In Hand', group: true, type: T.CASH, children: [
              { code: '1131', name: 'Cash', key: 'cash', type: T.CASH },
              { code: '1132', name: 'Petty Cash', key: 'petty_cash', type: T.CASH },
            ] },
            { code: '1140', name: 'Loans and Advances (Assets)', group: true, children: [
              { code: '1141', name: 'Advances to Suppliers', key: 'supplier_advances' },
              { code: '1142', name: 'Employee Advances', key: 'employee_advances' },
              { code: '1143', name: 'Prepaid Expenses', key: 'prepaid_expenses' },
              { code: '1144', name: 'Deferred Expense', key: 'deferred_expense' },
            ] },
            { code: '1150', name: 'Securities and Deposits', group: true, children: [
              { code: '1151', name: 'Earnest Money', key: 'earnest_money' },
              { code: '1152', name: 'Security Deposits', key: 'security_deposits' },
            ] },
            { code: '1160', name: 'Stock Assets', group: true, type: T.STOCK, children: [
              { code: '1161', name: 'Stock In Hand', key: 'stock_in_hand', type: T.STOCK },
              { code: '1162', name: 'Goods In Transit', key: 'goods_in_transit', type: T.STOCK },
            ] },
            { code: '1170', name: 'Tax Assets', group: true, children: [
              { code: '1171', name: 'Input Tax CGST', key: 'input_cgst', type: T.TAX },
              { code: '1172', name: 'Input Tax SGST', key: 'input_sgst', type: T.TAX },
              { code: '1173', name: 'Input Tax IGST', key: 'input_igst', type: T.TAX },
              { code: '1174', name: 'Input Tax Cess', key: 'input_cess', type: T.TAX },
              { code: '1175', name: 'Input Tax CGST RCM', key: 'input_cgst_rcm', type: T.TAX },
              { code: '1176', name: 'Input Tax SGST RCM', key: 'input_sgst_rcm', type: T.TAX },
              { code: '1177', name: 'Input Tax IGST RCM', key: 'input_igst_rcm', type: T.TAX },
              { code: '1178', name: 'TDS Receivable', key: 'tds_receivable', type: T.TAX },
              { code: '1179', name: 'TCS Receivable', key: 'tcs_receivable', type: T.TAX },
            ] },
          ],
        },
        {
          code: '1200', name: 'Fixed Assets', group: true,
          children: [
            { code: '1201', name: 'Buildings', key: 'buildings', type: T.FIXED_ASSET },
            { code: '1202', name: 'Plants and Machineries', key: 'plants_machineries', type: T.FIXED_ASSET },
            { code: '1203', name: 'Furniture and Fixtures', key: 'furniture_fixtures', type: T.FIXED_ASSET },
            { code: '1204', name: 'Office Equipment', key: 'office_equipment', type: T.FIXED_ASSET },
            { code: '1205', name: 'Electronic Equipment', key: 'electronic_equipment', type: T.FIXED_ASSET },
            { code: '1206', name: 'Vehicles', key: 'vehicles', type: T.FIXED_ASSET },
            { code: '1207', name: 'Software', key: 'software', type: T.FIXED_ASSET },
            { code: '1208', name: 'Accumulated Depreciation', key: 'accumulated_depreciation', type: T.ACCUMULATED_DEPRECIATION },
            { code: '1209', name: 'Capital Work in Progress', key: 'cwip', type: T.CAPITAL_WORK_IN_PROGRESS },
            { code: '1210', name: 'Asset Received But Not Billed', key: 'asset_received_not_billed', type: T.ASSET_RECEIVED_NOT_BILLED },
          ],
        },
        { code: '1300', name: 'Investments', group: true, children: [
          { code: '1301', name: 'Long-term Investments', key: 'long_term_investments' },
        ] },
        { code: '1400', name: 'Temporary Accounts', group: true, children: [
          { code: '1401', name: 'Temporary Opening', key: 'temporary_opening', type: T.TEMPORARY },
        ] },
      ],
    },
    {
      code: '2000', name: 'Source of Funds (Liabilities)', rootType: LIABILITY, group: true,
      children: [
        {
          code: '2100', name: 'Current Liabilities', group: true,
          children: [
            { code: '2110', name: 'Accounts Payable', group: true, children: [
              { code: '2111', name: 'Creditors', key: 'creditors', type: T.PAYABLE },
              { code: '2112', name: 'Payroll Payable', key: 'payroll_payable', type: T.PAYABLE },
            ] },
            { code: '2120', name: 'Stock Liabilities', group: true, children: [
              { code: '2121', name: 'Stock Received But Not Billed', key: 'stock_received_not_billed', type: T.STOCK_RECEIVED_NOT_BILLED },
            ] },
            { code: '2130', name: 'Duties and Taxes', group: true, type: T.TAX, children: [
              { code: '2131', name: 'Output Tax CGST', key: 'output_cgst', type: T.TAX },
              { code: '2132', name: 'Output Tax SGST', key: 'output_sgst', type: T.TAX },
              { code: '2133', name: 'Output Tax IGST', key: 'output_igst', type: T.TAX },
              { code: '2134', name: 'Output Tax Cess', key: 'output_cess', type: T.TAX },
              { code: '2135', name: 'Output Tax CGST RCM', key: 'output_cgst_rcm', type: T.TAX },
              { code: '2136', name: 'Output Tax SGST RCM', key: 'output_sgst_rcm', type: T.TAX },
              { code: '2137', name: 'Output Tax IGST RCM', key: 'output_igst_rcm', type: T.TAX },
              { code: '2138', name: 'TDS Payable', key: 'tds_payable', type: T.TAX },
              { code: '2139', name: 'TCS Payable', key: 'tcs_payable', type: T.TAX },
            ] },
            { code: '2140', name: 'Advances from Customers', group: true, children: [
              { code: '2141', name: 'Customer Advances', key: 'customer_advances' },
              { code: '2142', name: 'Deferred Revenue', key: 'deferred_revenue' },
            ] },
            { code: '2150', name: 'Provisions', group: true, children: [
              { code: '2151', name: 'Provision for Expenses', key: 'provision_expenses' },
            ] },
            // Customs duty, IGST and cess on bills of entry (slice 9.4), owed to customs until paid.
            { code: '2160', name: 'Customs Duty Payable', key: 'customs_duty_payable' },
          ],
        },
        {
          code: '2200', name: 'Loans (Liabilities)', group: true,
          children: [
            { code: '2201', name: 'Secured Loans', key: 'secured_loans' },
            { code: '2202', name: 'Unsecured Loans', key: 'unsecured_loans' },
            { code: '2203', name: 'Bank Overdraft Account', key: 'bank_overdraft', type: T.BANK },
          ],
        },
      ],
    },
    {
      code: '3000', name: 'Equity', rootType: EQUITY, group: true,
      children: [
        { code: '3001', name: 'Share Capital', key: 'share_capital', type: T.EQUITY },
        { code: '3002', name: "Owner's Capital", key: 'owners_capital', type: T.EQUITY },
        { code: '3003', name: 'Reserves and Surplus', key: 'reserves_surplus', type: T.EQUITY },
        { code: '3004', name: 'Retained Earnings', key: 'retained_earnings', type: T.EQUITY },
        { code: '3005', name: 'Drawings', key: 'drawings', type: T.EQUITY },
      ],
    },
    {
      code: '4000', name: 'Income', rootType: INCOME, group: true,
      children: [
        { code: '4100', name: 'Direct Income', group: true, children: [
          { code: '4101', name: 'Sales', key: 'sales', type: T.INCOME_ACCOUNT },
          { code: '4102', name: 'Service Income', key: 'service_income', type: T.INCOME_ACCOUNT },
          { code: '4103', name: 'Sales Returns', key: 'sales_returns', type: T.INCOME_ACCOUNT },
        ] },
        { code: '4200', name: 'Indirect Income', group: true, children: [
          { code: '4201', name: 'Interest Income', key: 'interest_income', type: T.INCOME_ACCOUNT },
          { code: '4202', name: 'Discount Received', key: 'discount_received', type: T.INCOME_ACCOUNT },
          { code: '4203', name: 'Other Income', key: 'other_income', type: T.INCOME_ACCOUNT },
        ] },
      ],
    },
    {
      code: '5000', name: 'Expenses', rootType: EXPENSE, group: true,
      children: [
        { code: '5100', name: 'Direct Expenses', group: true, children: [
          { code: '5110', name: 'Stock Expenses', group: true, children: [
            { code: '5111', name: 'Cost of Goods Sold', key: 'cost_of_goods_sold', type: T.COST_OF_GOODS_SOLD },
            { code: '5112', name: 'Stock Adjustment', key: 'stock_adjustment', type: T.STOCK_ADJUSTMENT },
            { code: '5113', name: 'Expenses Included In Valuation', key: 'expenses_included_in_valuation', type: T.EXPENSES_INCLUDED_IN_VALUATION },
            { code: '5114', name: 'Purchase Price Variance', key: 'purchase_variance', type: T.STOCK_ADJUSTMENT },
            { code: '5115', name: 'Stock Write-off (Damage)', key: 'stock_damage', type: T.STOCK_ADJUSTMENT },
          ] },
          { code: '5120', name: 'Freight Inward', key: 'freight_inward', type: T.CHARGEABLE },
          // Basic customs duty and social welfare surcharge on imported goods (slice 9.4).
          { code: '5130', name: 'Customs Duty', key: 'customs_duty', type: T.CHARGEABLE },
        ] },
        { code: '5200', name: 'Indirect Expenses', group: true, children: [
          { code: '5201', name: 'Salaries and Wages', key: 'salaries', type: T.EXPENSE_ACCOUNT },
          { code: '5202', name: 'Office Rent', key: 'office_rent', type: T.EXPENSE_ACCOUNT },
          { code: '5203', name: 'Utilities', key: 'utilities', type: T.EXPENSE_ACCOUNT },
          { code: '5204', name: 'Telephone and Internet', key: 'telephone', type: T.EXPENSE_ACCOUNT },
          { code: '5205', name: 'Printing and Stationery', key: 'printing_stationery', type: T.EXPENSE_ACCOUNT },
          { code: '5206', name: 'Travel and Conveyance', key: 'travel', type: T.EXPENSE_ACCOUNT },
          { code: '5207', name: 'Marketing and Advertising', key: 'marketing', type: T.EXPENSE_ACCOUNT },
          { code: '5208', name: 'Repairs and Maintenance', key: 'repairs_maintenance', type: T.EXPENSE_ACCOUNT },
          { code: '5209', name: 'Legal and Professional Fees', key: 'legal_professional', type: T.EXPENSE_ACCOUNT },
          { code: '5210', name: 'Freight and Forwarding (Outward)', key: 'freight_outward', type: T.EXPENSE_ACCOUNT },
          { code: '5211', name: 'Commission on Sales', key: 'sales_commission', type: T.EXPENSE_ACCOUNT },
          { code: '5212', name: 'Bank Charges', key: 'bank_charges', type: T.EXPENSE_ACCOUNT },
          { code: '5213', name: 'Insurance', key: 'insurance', type: T.EXPENSE_ACCOUNT },
          { code: '5214', name: 'Depreciation', key: 'depreciation', type: T.DEPRECIATION },
          { code: '5215', name: 'Round Off', key: 'round_off', type: T.ROUND_OFF },
          { code: '5216', name: 'Write Off', key: 'write_off', type: T.EXPENSE_ACCOUNT },
          { code: '5217', name: 'Exchange Gain/Loss', key: 'exchange_gain_loss', type: T.EXPENSE_ACCOUNT },
          { code: '5218', name: 'Unrealized Exchange Gain/Loss', key: 'unrealized_exchange_gain_loss', type: T.EXPENSE_ACCOUNT },
          { code: '5219', name: 'Discount Allowed', key: 'discount_allowed', type: T.EXPENSE_ACCOUNT },
          { code: '5220', name: 'Cash Short and Over', key: 'cash_short_over', type: T.EXPENSE_ACCOUNT },
          { code: '5221', name: 'Gain/Loss on Asset Disposal', key: 'asset_disposal_gain_loss', type: T.EXPENSE_ACCOUNT },
          { code: '5222', name: 'Bad Debts', key: 'bad_debts', type: T.EXPENSE_ACCOUNT },
          { code: '5223', name: 'Miscellaneous Expenses', key: 'misc_expenses', type: T.EXPENSE_ACCOUNT },
          // Interest on TDS paid late (section 201(1A)) and the late filing fee (234E), paid on a TDS challan (slice 9.5).
          { code: '5224', name: 'Interest and Fees on Taxes', key: 'tax_interest_fees', type: T.EXPENSE_ACCOUNT },
        ] },
      ],
    },
  ],
};
