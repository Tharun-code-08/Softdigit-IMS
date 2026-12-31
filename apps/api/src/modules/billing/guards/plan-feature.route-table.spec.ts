import { readdirSync, statSync } from 'fs';
import { join, relative, sep } from 'path';
import { PATH_METADATA } from '@nestjs/common/constants';
import { REQUIRES_PLAN_FEATURE_KEY, type PlanFeatureRequirement } from '../decorators/requires-plan-feature.decorator';

/**
 * Every route PlanFeatureGuard gates by an explicit @RequiresPlanFeature (#240),
 * outside the module registry. Adding, removing or changing one is a reviewed
 * change to this list.
 */
const EXPLICIT: Record<string, PlanFeatureRequirement> = {
  // Accounting a trial does not include (Pro and Plus).
  BankReconciliationController: { feature: 'accounting_standard', reads: false },
  BankRulesController: { feature: 'accounting_standard', reads: false },
  ChequesController: { feature: 'accounting_standard', reads: false },
  TdsController: { feature: 'accounting_standard', reads: false },
  TdsChallansController: { feature: 'accounting_standard', reads: false },
  Gstr2bController: { feature: 'gst_returns', reads: false },
  Gstr3bFilingsController: { feature: 'gst_returns', reads: false },
  BillsOfEntryController: { feature: 'gst_returns', reads: false },
  CollectionsController: { feature: 'accounting_standard', reads: false },
  LateFeesController: { feature: 'accounting_standard', reads: false },
  'AccountingReportsController.cashFlow': { feature: 'accounting_standard', reads: true },
  // Advanced accounting (Plus only).
  RecurringJournalsController: { feature: 'accounting_advanced', reads: false },
  BudgetsController: { feature: 'accounting_advanced', reads: false },
  CompanyGroupsController: { feature: 'accounting_advanced', reads: false },
  GroupReportsController: { feature: 'accounting_advanced', reads: true },
  AssetsController: { feature: 'accounting_advanced', reads: false },
  DeferredController: { feature: 'accounting_advanced', reads: false },
  FxRevaluationController: { feature: 'accounting_advanced', reads: false },
  ExchangeRatesController: { feature: 'accounting_advanced', reads: false },
  BankGuaranteesController: { feature: 'accounting_advanced', reads: false },
  PaymentOrdersController: { feature: 'accounting_advanced', reads: false },
  InvoiceDiscountingController: { feature: 'accounting_advanced', reads: false },
  ShareRegisterController: { feature: 'accounting_advanced', reads: false },
  CustomerSubscriptionsController: { feature: 'accounting_advanced', reads: false },
  EinvoicesController: { feature: 'einvoicing', reads: false },
  FinancialAnalysisController: { feature: 'accounting_advanced', reads: true },
  StatementTemplatesController: { feature: 'accounting_advanced', reads: true },
  'GstPortalController.setEinvoicing': { feature: 'einvoicing', reads: false },
  // Plus only: enterprise reports (reading is the feature) and customization.
  'ReportsController.enterpriseReport': { feature: 'enterprise_reports', reads: true },
  'ReportsController.enterpriseExport': { feature: 'enterprise_reports', reads: true },
  FormStudioController: { feature: 'customization', reads: false },
  ExtensionsController: { feature: 'customization', reads: false },
  // Downloading reports starts at Pro.
  'AssetsController.incomeTaxDepreciationCsv': { feature: 'report_export', reads: true },
  'AttendanceReportsController.file': { feature: 'report_export', reads: false },
  'BankReconciliationController.clearanceCsv': { feature: 'report_export', reads: true },
  'BudgetsController.varianceCsv': { feature: 'report_export', reads: true },
  'GstRegistersController.hsnCsv': { feature: 'report_export', reads: true },
  'GstRegistersController.purchasesCsv': { feature: 'report_export', reads: true },
  'GstRegistersController.salesCsv': { feature: 'report_export', reads: true },
  'Gstr2bController.csv': { feature: 'report_export', reads: true },
  'JoinersLeaversController.file': { feature: 'report_export', reads: false },
  'LedgerHealthController.csv': { feature: 'report_export', reads: true },
  'PayReportsController.costsFile': { feature: 'report_export', reads: false },
  'PayReportsController.registerFile': { feature: 'report_export', reads: false },
  'PaymentOrdersController.csv': { feature: 'report_export', reads: true },
  'PayrollController.exportRun': { feature: 'report_export', reads: true },
  'ShareRegisterController.balanceCsv': { feature: 'report_export', reads: true },
  'ShareRegisterController.ledgerCsv': { feature: 'report_export', reads: true },
  'TdsChallansController.form26qCsv': { feature: 'report_export', reads: true },
  'TdsController.reportCsv': { feature: 'report_export', reads: true },
  AuditController: { feature: 'audit_rbac', reads: true },
  ConnectionsController: { feature: 'integrations', reads: false },
  ConnectorExecutionsController: { feature: 'integrations', reads: false },
  IntegrationSyncsController: { feature: 'integrations', reads: false },
  // The point of sale lives in the invoicing module but starts at Pro.
  PosController: { feature: 'pos', reads: false },
  PosDaySummaryController: { feature: 'pos', reads: false },
  PosMenuController: { feature: 'pos', reads: false },
  PosProfilesController: { feature: 'pos', reads: false },
  PosShiftsController: { feature: 'pos', reads: false },
  SecretVaultController: { feature: 'integrations', reads: false },
};

/** Directories whose every controller is part of the integration hub. */
const INTEGRATION_HUB = ['modules/integrations', 'modules/secret-vault'];

function controllerFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return controllerFiles(path);
    return name.endsWith('.controller.ts') ? [path] : [];
  });
}

/** The explicit plan requirement of each controller and of each of its handlers, by "Class" or "Class.method". */
function requirements(): { file: string; target: string; requirement: PlanFeatureRequirement | undefined }[] {
  const src = join(__dirname, '..', '..', '..');
  // With "/" on every platform, as INTEGRATION_HUB names its directories: Windows separates with "\".
  const path = (file: string) => relative(src, file).split(sep).join('/');
  return controllerFiles(src).flatMap((file) =>
    Object.values(require(file) as Record<string, unknown>)
      .filter((value): value is new (...args: never[]) => object => typeof value === 'function')
      .filter((cls) => Reflect.getMetadata(PATH_METADATA, cls) !== undefined)
      .flatMap((cls) => [
        { file: path(file), target: cls.name, requirement: Reflect.getMetadata(REQUIRES_PLAN_FEATURE_KEY, cls) as PlanFeatureRequirement | undefined },
        ...Object.getOwnPropertyNames(cls.prototype)
          .filter((m) => m !== 'constructor')
          .map((m) => ({
            file: path(file),
            target: `${cls.name}.${m}`,
            requirement: Reflect.getMetadata(REQUIRES_PLAN_FEATURE_KEY, (cls.prototype as Record<string, object>)[m]) as PlanFeatureRequirement | undefined,
          })),
      ]),
  );
}

describe('@RequiresPlanFeature route table (#240)', () => {
  const all = requirements();

  it('lists every explicit plan gate', () => {
    const declared = Object.fromEntries(all.filter((r) => r.requirement).map((r) => [r.target, r.requirement]));
    expect(declared).toEqual(EXPLICIT);
  });

  it('gates every controller of the integration hub by the integrations feature', () => {
    const hub = all.filter((r) => !r.target.includes('.') && INTEGRATION_HUB.some((dir) => r.file.startsWith(dir)));
    expect(hub.length).toBeGreaterThanOrEqual(4);
    expect(hub.filter((r) => r.requirement?.feature !== 'integrations').map((r) => r.file)).toEqual([]);
  });
});
