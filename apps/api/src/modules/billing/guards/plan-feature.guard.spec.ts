import { ExecutionContext, ForbiddenException } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { SubscriptionPlan } from '@prisma/client';
import { RequiresModule } from '../../../common/config/requires-module.decorator';
import { RequiresPlanFeature } from '../decorators/requires-plan-feature.decorator';
import { TrialDocumentCap } from '../decorators/trial-document-cap.decorator';
import type { SubscriptionService } from '../subscription.service';
import { PlanFeatureGuard } from './plan-feature.guard';

@RequiresModule('purchase-orders')
class PoController {
  write() {}
}
@RequiresModule('contracts')
class ContractsController {
  write() {}
}
@RequiresModule('api-access')
class ApiAccessController {
  write() {}
}
@RequiresModule('products')
class ProductsController {
  write() {}
}
class OpenController {
  write() {}
}
@RequiresPlanFeature('integrations')
class ConnectionsLikeController {
  write() {}
}
@RequiresPlanFeature('audit_rbac', { reads: true })
class AuditLikeController {
  write() {}
}
// The point of sale: an invoicing controller that names its own feature.
@RequiresModule('invoices')
@RequiresPlanFeature('pos')
class PosLikeController {
  write() {}
}
@RequiresModule('invoices')
class InvoicesLikeController {
  @TrialDocumentCap('invoices')
  write() {}
}
@RequiresModule('accounting')
@RequiresPlanFeature('accounting_advanced')
class BudgetsLikeController {
  write() {}
}
@RequiresModule('dispatch')
class DispatchController {
  write() {}
}
@RequiresModule('eway-bills')
class EwayController {
  write() {}
}

function ctx(cls: new () => object, method: string, companyId: string | null = 'c1', type = 'http'): ExecutionContext {
  return {
    getType: () => type,
    getClass: () => cls,
    getHandler: () => (cls.prototype as Record<string, unknown>).write,
    switchToHttp: () => ({ getRequest: () => ({ method, user: companyId === undefined ? undefined : { companyId } }) }),
  } as unknown as ExecutionContext;
}

function setup(plan: SubscriptionPlan | null, documents = 0) {
  const subscriptions = { currentPlan: jest.fn().mockResolvedValue(plan), trialDocumentCount: jest.fn().mockResolvedValue(documents) };
  return { guard: new PlanFeatureGuard(new Reflector(), subscriptions as unknown as SubscriptionService), subscriptions };
}

describe('PlanFeatureGuard', () => {
  it('refuses writes to a plan-gated module the plan does not include', async () => {
    const { guard } = setup(SubscriptionPlan.TRIAL);
    for (const method of ['POST', 'PATCH', 'PUT', 'DELETE']) {
      const error = await guard.canActivate(ctx(ContractsController, method)).catch((e: unknown) => e);
      expect(error).toBeInstanceOf(ForbiddenException);
      expect((error as ForbiddenException).getResponse()).toMatchObject({
        code: 'PLAN_FEATURE_REQUIRED',
        // A feature Pro has: any paid plan will do.
        message: 'Contracts requires a paid plan. Upgrade from Settings → Upgrade.',
        details: { feature: 'contracts', module: 'contracts' },
      });
    }
    // A feature only Plus has names Plus, on the trial and on Pro alike.
    for (const plan of [SubscriptionPlan.TRIAL, SubscriptionPlan.PRO]) {
      const error = await setup(plan).guard.canActivate(ctx(ApiAccessController, 'POST')).catch((e: unknown) => e);
      expect((error as ForbiddenException).getResponse()).toMatchObject({
        code: 'PLAN_FEATURE_REQUIRED',
        message: 'API Access requires the Plus plan. Upgrade from Settings → Upgrade.',
        details: { feature: 'api', module: 'api-access' },
      });
    }
    await expect(setup(SubscriptionPlan.PLUS).guard.canActivate(ctx(ApiAccessController, 'POST'))).resolves.toBe(true);
  });

  it('lets reads through on any plan, so downgraded companies keep their documents', async () => {
    const { guard, subscriptions } = setup(SubscriptionPlan.TRIAL);
    for (const method of ['GET', 'HEAD', 'OPTIONS']) {
      await expect(guard.canActivate(ctx(ContractsController, method))).resolves.toBe(true);
    }
    expect(subscriptions.currentPlan).not.toHaveBeenCalled();
  });

  it('gates a route outside the module registry by the feature it names (#240)', async () => {
    // integrations: writes only, so a downgraded company still sees its connections.
    const trial = setup(SubscriptionPlan.TRIAL);
    const error = await trial.guard.canActivate(ctx(ConnectionsLikeController, 'PUT')).catch((e: unknown) => e);
    expect((error as ForbiddenException).getResponse()).toEqual({
      code: 'PLAN_FEATURE_REQUIRED',
      message: 'Integrations requires a paid plan. Upgrade from Settings → Upgrade.',
      details: { feature: 'integrations' },
    });
    await expect(trial.guard.canActivate(ctx(ConnectionsLikeController, 'GET'))).resolves.toBe(true);
    await expect(setup(SubscriptionPlan.PRO).guard.canActivate(ctx(ConnectionsLikeController, 'PUT'))).resolves.toBe(true);

    // audit_rbac: reading is the feature, so reads are gated too; Pro does not have it, Plus does.
    const pro = setup(SubscriptionPlan.PRO);
    for (const method of ['GET', 'POST']) {
      const refused = await pro.guard.canActivate(ctx(AuditLikeController, method)).catch((e: unknown) => e);
      expect((refused as ForbiddenException).getResponse()).toMatchObject({
        code: 'PLAN_FEATURE_REQUIRED',
        message: 'Audit logging requires the Plus plan. Upgrade from Settings → Upgrade.',
        details: { feature: 'audit_rbac' },
      });
    }
    await expect(setup(SubscriptionPlan.PLUS).guard.canActivate(ctx(AuditLikeController, 'GET'))).resolves.toBe(true);
  });

  it('gates the point of sale, e-way bills and dispatch by plan', async () => {
    // The named feature wins over the module: invoicing is on the trial, the point of sale is not.
    const trial = setup(SubscriptionPlan.TRIAL);
    const pos = await trial.guard.canActivate(ctx(PosLikeController, 'POST')).catch((e: unknown) => e);
    expect((pos as ForbiddenException).getResponse()).toEqual({
      code: 'PLAN_FEATURE_REQUIRED',
      message: 'The point of sale requires a paid plan. Upgrade from Settings → Upgrade.',
      details: { feature: 'pos', module: 'invoices' },
    });
    await expect(trial.guard.canActivate(ctx(PosLikeController, 'GET'))).resolves.toBe(true);
    const eway = await trial.guard.canActivate(ctx(EwayController, 'POST')).catch((e: unknown) => e);
    expect((eway as ForbiddenException).getResponse()).toMatchObject({
      message: 'E-Way Bills requires a paid plan. Upgrade from Settings → Upgrade.',
      details: { feature: 'eway_bills', module: 'eway-bills' },
    });
    for (const cls of [PosLikeController, EwayController]) {
      await expect(setup(SubscriptionPlan.PRO).guard.canActivate(ctx(cls, 'POST'))).resolves.toBe(true);
    }

    // Dispatch is only on Plus.
    const dispatch = await setup(SubscriptionPlan.PRO).guard.canActivate(ctx(DispatchController, 'POST')).catch((e: unknown) => e);
    expect((dispatch as ForbiddenException).getResponse()).toMatchObject({
      message: 'Dispatch requires the Plus plan. Upgrade from Settings → Upgrade.',
      details: { feature: 'dispatch', module: 'dispatch' },
    });
    await expect(setup(SubscriptionPlan.PLUS).guard.canActivate(ctx(DispatchController, 'POST'))).resolves.toBe(true);
  });

  it('caps the documents a trial creates, and nothing on a paid plan', async () => {
    await expect(setup(SubscriptionPlan.TRIAL, 24).guard.canActivate(ctx(InvoicesLikeController, 'POST'))).resolves.toBe(true);
    const full = setup(SubscriptionPlan.TRIAL, 25);
    const refused = await full.guard.canActivate(ctx(InvoicesLikeController, 'POST')).catch((e: unknown) => e);
    expect((refused as ForbiddenException).getResponse()).toEqual({
      code: 'PLAN_LIMIT_REACHED',
      message: 'The trial allows up to 25 invoices and credit notes. Subscribe to add more.',
      details: { limit: 25, plan: 'TRIAL', document: 'invoices' },
    });
    expect(full.subscriptions.trialDocumentCount).toHaveBeenCalledWith('c1', 'invoices');
    // Reads are never capped, and paid plans are not counted at all.
    await expect(full.guard.canActivate(ctx(InvoicesLikeController, 'GET'))).resolves.toBe(true);
    const pro = setup(SubscriptionPlan.PRO, 500);
    await expect(pro.guard.canActivate(ctx(InvoicesLikeController, 'POST'))).resolves.toBe(true);
    expect(pro.subscriptions.trialDocumentCount).not.toHaveBeenCalled();
  });

  it('keeps advanced accounting for Plus', async () => {
    const refused = await setup(SubscriptionPlan.PRO).guard.canActivate(ctx(BudgetsLikeController, 'POST')).catch((e: unknown) => e);
    expect((refused as ForbiddenException).getResponse()).toMatchObject({
      code: 'PLAN_FEATURE_REQUIRED',
      message: 'This accounting feature requires the Plus plan. Upgrade from Settings → Upgrade.',
      details: { feature: 'accounting_advanced', module: 'accounting' },
    });
    await expect(setup(SubscriptionPlan.PLUS).guard.canActivate(ctx(BudgetsLikeController, 'POST'))).resolves.toBe(true);
  });

  it('allows writes when the plan includes the feature', async () => {
    // Purchase orders are on every plan; contracts start at Pro.
    for (const plan of [SubscriptionPlan.TRIAL, SubscriptionPlan.PRO, SubscriptionPlan.PLUS]) {
      await expect(setup(plan).guard.canActivate(ctx(PoController, 'POST'))).resolves.toBe(true);
    }
    for (const plan of [SubscriptionPlan.PRO, SubscriptionPlan.PLUS]) {
      await expect(setup(plan).guard.canActivate(ctx(ContractsController, 'POST'))).resolves.toBe(true);
    }
  });

  it('ignores modules without a plan gate, untagged routes, users without a company and non-http contexts', async () => {
    const { guard, subscriptions } = setup(SubscriptionPlan.TRIAL);
    await expect(guard.canActivate(ctx(ProductsController, 'POST'))).resolves.toBe(true);
    await expect(guard.canActivate(ctx(OpenController, 'POST'))).resolves.toBe(true);
    await expect(guard.canActivate(ctx(ContractsController, 'POST', null))).resolves.toBe(true);
    await expect(guard.canActivate(ctx(ContractsController, 'POST', 'c1', 'rpc'))).resolves.toBe(true);
    expect(subscriptions.currentPlan).not.toHaveBeenCalled();
  });

  it('lets an unknown company through (other guards and services handle it)', async () => {
    await expect(setup(null).guard.canActivate(ctx(ContractsController, 'POST'))).resolves.toBe(true);
  });
});
