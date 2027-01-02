import { METHOD_METADATA, PATH_METADATA } from '@nestjs/common/constants';
import { readdirSync, readFileSync, statSync } from 'fs';
import { join } from 'path';
import { PERMISSIONS_ANY_KEY } from '../decorators/require-any-permission.decorator';
import { PERMISSIONS_KEY } from '../decorators/require-permission.decorator';
import { satisfiesRoute } from './shop-permissions';

/**
 * Every route the Supervisor of a guest house can open through a permission. Of sales the role sees the
 * till and its open shift only. A route that appears here on its own shows something new to supervisors: add it only when it holds no sales.
 */
const REACH: Record<string, string[]> = {
  BarcodesController: ['list', 'listAll', 'lookup', 'markInvalid', 'scanLogs'],
  CompaniesController: ['get', 'getBranding', 'list'],
  CompanySettingsController: ['get', 'list'],
  DamagedStockController: ['create', 'get', 'list', 'post', 'print', 'remove', 'update'],
  ExportController: ['file', 'legacyFile', 'status'],
  GoodsIssuesController: ['create', 'get', 'list', 'post', 'print', 'remove', 'update'],
  GoodsReceiptsController: ['create', 'get', 'list', 'post', 'print', 'remove', 'send', 'update'],
  InventoryLotsController: ['expirySummary', 'fefoSuggestion', 'list'],
  LandedCostController: ['create', 'get', 'list', 'post', 'remove', 'update'],
  MaterialRequestsController: ['approvers', 'cancel', 'create', 'get', 'list', 'makePurchaseOrder', 'makeTransfer', 'submit', 'update'],
  OnboardingController: ['checks', 'config', 'preview', 'previewTemplate', 'status', 'templates'],
  PosController: ['completeSale', 'previewSale'],
  PosMenuController: ['get', 'save'],
  PosProfilesController: ['list'],
  // Only the open shift, with its totals: pos-shifts.service.ts leaves closed ones out.
  PosShiftsController: ['close', 'detail', 'list', 'open'],
  PriceUpdatesController: ['list'],
  PricingController: ['listItems', 'listPriceLists', 'listRules', 'resolve'],
  ProductAttributesController: ['list'],
  ProductCategoriesController: ['list'],
  ProductUnitsController: ['list'],
  ProductVariantsController: ['list'],
  ProductsController: ['get', 'gstCategoryRules', 'gstRates', 'history', 'list', 'reorderSuggestion', 'searchHsn'],
  PurchaseOrdersController: ['cancel', 'confirm', 'confirmCancel', 'create', 'exportPdf', 'get', 'list', 'requestCancel', 'send', 'update'],
  RegionalSettingsController: ['get'],
  ReportsController: ['inventory', 'lowStock', 'lowStockOf'],
  ShopsController: ['get', 'list'],
  StockTransfersController: ['create', 'get', 'list', 'post', 'remove'],
  StocktakeController: ['approvers', 'cancel', 'counters', 'create', 'detail', 'list', 'saveLines', 'settings', 'start', 'submit', 'updateItem'],
  StorageLocationsController: ['get', 'list'],
  SupplierBookController: ['addresses', 'contacts'],
  SuppliersController: ['deletionImpact', 'get', 'list', 'oneTimeParties'],
  UomsController: ['list'],
  WarehouseController: ['inventory'],
};

const SRC = join(__dirname, '..', '..');

const supervisor = (): string[] => {
  const seed = readFileSync(join(SRC, '..', 'prisma', 'seed.ts'), 'utf8');
  const block = /const SUPERVISOR_PERMISSIONS = \[([\s\S]*?)\];/.exec(seed)?.[1] ?? '';
  return [...block.matchAll(/'([^']+)'/g)].map((match) => match[1]);
};

const controllerFiles = (dir: string): string[] =>
  readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return controllerFiles(path);
    return name.endsWith('.controller.ts') ? [path] : [];
  });

function reached(permissions: string[]): Record<string, string[]> {
  const out: Record<string, string[]> = {};
  const classes = controllerFiles(SRC)
    .flatMap((file) => Object.values(require(file) as Record<string, unknown>))
    .filter((value): value is new (...args: never[]) => unknown => typeof value === 'function' && Reflect.getMetadata(PATH_METADATA, value) !== undefined);
  for (const cls of classes) {
    // Comments follow the record they sit on; record-comments.controller.spec.ts covers them.
    if (cls.name.endsWith('CommentsController')) continue;
    for (const name of Object.getOwnPropertyNames(cls.prototype)) {
      const handler = (cls.prototype as Record<string, unknown>)[name];
      if (name === 'constructor' || typeof handler !== 'function' || Reflect.getMetadata(METHOD_METADATA, handler) === undefined) continue;
      const asked = (key: string) => (Reflect.getMetadata(key, handler) ?? Reflect.getMetadata(key, cls) ?? []) as string[];
      const route = { any: asked(PERMISSIONS_ANY_KEY), all: asked(PERMISSIONS_KEY) };
      if (!route.any.length && !route.all.length) continue;
      if (satisfiesRoute(permissions, route)) (out[cls.name] ??= []).push(name);
    }
  }
  for (const names of Object.values(out)) names.sort();
  return out;
}

describe('what a guest house supervisor can open', () => {
  it('is stock, buying and the till, and no past bill, past shift or report', () => {
    expect(reached(supervisor())).toEqual(REACH);
  });

  it('holds none of the permissions that also open sales', () => {
    const held = supervisor();
    expect(held.length).toBeGreaterThan(10);
    expect(held.filter((permission) => /^(shop|report|accounting|compliance|billing|quote|crm_\w+|payroll|user|settings):/.test(permission))).toEqual([]);
    expect(held).not.toContain('purchase_order:approve');
  });
});
