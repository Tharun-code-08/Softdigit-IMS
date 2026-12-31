import { AiUsagePurpose } from '@prisma/client';
import {
  AI_CONTROLS_KEY,
  AiGuardrailsService,
  DEFAULT_AI_CONTROLS,
  TENANT_CONTROL_PREFIX,
  budgetMonthKey,
  parseControls,
  parseTenantControl,
  percentUsed,
  thresholdReached,
  type AiControls,
  type TenantAiControl,
} from './ai-guardrails.service';

const COMPANY = '11111111-1111-4111-8111-111111111111';

function harness(opts: { controls?: Partial<AiControls>; tenant?: TenantAiControl; spend?: Partial<Record<AiUsagePurpose, number>>; supportEnvCents?: string } = {}) {
  const settings = new Map<string, unknown>();
  settings.set(AI_CONTROLS_KEY, { ...DEFAULT_AI_CONTROLS, ...opts.controls });
  if (opts.tenant) settings.set(TENANT_CONTROL_PREFIX + COMPANY, opts.tenant);
  const prisma = {
    systemSetting: {
      findUnique: jest.fn(async ({ where }: { where: { key: string } }) => (settings.has(where.key) ? { value: settings.get(where.key) } : null)),
      findMany: jest.fn(async () => [...settings.entries()].filter(([k]) => k.startsWith(TENANT_CONTROL_PREFIX)).map(([key, value]) => ({ key, value }))),
    },
    aiUsageLog: {
      groupBy: jest.fn(async (args: { by: string[] }) =>
        args.by[0] === 'purpose'
          ? Object.entries(opts.spend ?? {}).map(([purpose, micros]) => ({ purpose, _sum: { costMicros: BigInt(micros ?? 0) } }))
          : [{ companyId: COMPANY, _sum: { costMicros: BigInt((opts.spend?.ASSISTANT ?? 0) + (opts.spend?.WHATSAPP ?? 0)) } }],
      ),
    },
    company: { findMany: jest.fn(async () => [{ id: COMPANY, companyName: 'Acme Traders' }]) },
  };
  const config = { get: jest.fn((key: string) => (key === 'SUPPORT_AI_MONTHLY_CAP_CENTS' ? (opts.supportEnvCents ?? '2500') : undefined)) };
  const notifications = { dispatch: jest.fn(async () => ({ notificationId: 'n1' })) };
  const service = new AiGuardrailsService(prisma as never, config as never, notifications as never);
  return { service, prisma, notifications };
}

describe('AI guardrails: stored values', () => {
  it('reads malformed or missing controls as the defaults, never as "no limits"', () => {
    expect(parseControls(null)).toEqual(DEFAULT_AI_CONTROLS);
    expect(parseControls({ assistantStopped: 'yes', globalBudgetCents: -5, assistantBudgetCents: 1.5, supportBudgetCents: 1e12, reducedDailyRequests: 'x' })).toEqual(DEFAULT_AI_CONTROLS);
    expect(parseControls({ assistantStopped: true, globalBudgetCents: 0, reducedDailyRequests: 5 })).toMatchObject({ assistantStopped: true, globalBudgetCents: 0, reducedDailyRequests: 5 });
    expect(parseTenantControl({ mode: 'off', monthlyCostCentsLimit: 'a lot' })).toEqual({ mode: 'normal', monthlyCostCentsLimit: null });
  });

  it('works out percent used and the highest alert level reached', () => {
    expect(percentUsed(700_000, 1_000_000)).toBe(70);
    expect(percentUsed(1, 0)).toBe(100);
    expect(percentUsed(5, null)).toBeNull();
    expect([69.9, 70, 84.9, 85, 99.9, 100, 250].map(thresholdReached)).toEqual([null, 70, 70, 85, 85, 100, 100]);
    expect(thresholdReached(null)).toBeNull();
  });

  it('keys budgets by the India-time month', () => {
    expect(budgetMonthKey(new Date('2026-11-30T18:29:59Z'))).toBe('2026-11');
    expect(budgetMonthKey(new Date('2026-11-30T18:30:00Z'))).toBe('2026-12');
  });
});

describe('AiGuardrailsService.gate', () => {
  it('lets a turn through with no controls set', async () => {
    const { service } = harness();
    await expect(service.gate(AiUsagePurpose.ASSISTANT, COMPANY)).resolves.toEqual({ allowed: true, tenant: { mode: 'normal', monthlyCostCentsLimit: null } });
  });

  it('stops each purpose with its own emergency stop', async () => {
    const assistantOff = harness({ controls: { assistantStopped: true } }).service;
    expect(await assistantOff.gate(AiUsagePurpose.ASSISTANT, COMPANY)).toEqual({ allowed: false, reason: 'stopped' });
    expect(await assistantOff.gate(AiUsagePurpose.WHATSAPP, COMPANY)).toEqual({ allowed: false, reason: 'stopped' });
    expect((await assistantOff.gate(AiUsagePurpose.SUPPORT, COMPANY)).allowed).toBe(true);
    const supportOff = harness({ controls: { supportStopped: true } }).service;
    expect(await supportOff.gate(AiUsagePurpose.SUPPORT, COMPANY)).toEqual({ allowed: false, reason: 'stopped' });
    expect((await supportOff.gate(AiUsagePurpose.ASSISTANT, COMPANY)).allowed).toBe(true);
  });

  it('pauses one tenant’s assistant, refuses documents in reduced service, and never stops the support bot for a tenant', async () => {
    const paused = harness({ tenant: { mode: 'paused', monthlyCostCentsLimit: null } }).service;
    expect(await paused.gate(AiUsagePurpose.ASSISTANT, COMPANY)).toEqual({ allowed: false, reason: 'tenant_paused' });
    expect((await paused.gate(AiUsagePurpose.ASSISTANT, '22222222-2222-4222-8222-222222222222')).allowed).toBe(true);
    expect((await paused.gate(AiUsagePurpose.SUPPORT, COMPANY)).allowed).toBe(true);
    const reduced = harness({ tenant: { mode: 'reduced', monthlyCostCentsLimit: null } }).service;
    expect(await reduced.gate(AiUsagePurpose.ASSISTANT, COMPANY, { attachments: true })).toEqual({ allowed: false, reason: 'reduced_no_attachments' });
    expect((await reduced.gate(AiUsagePurpose.ASSISTANT, COMPANY)).allowed).toBe(true);
  });

  it('keeps the assistant and support budgets apart, and the global budget over both', async () => {
    const spend = { ASSISTANT: 600_000, WHATSAPP: 400_000, SUPPORT: 300_000 };
    const assistantFull = harness({ controls: { assistantBudgetCents: 100 }, spend }).service; // $1 cap, $1 spent in-app + WhatsApp
    expect(await assistantFull.gate(AiUsagePurpose.WHATSAPP, COMPANY)).toEqual({ allowed: false, reason: 'assistant_budget' });
    expect((await assistantFull.gate(AiUsagePurpose.SUPPORT, COMPANY)).allowed).toBe(true);

    const supportFull = harness({ controls: { supportBudgetCents: 30 }, spend }).service;
    expect(await supportFull.gate(AiUsagePurpose.SUPPORT, COMPANY)).toEqual({ allowed: false, reason: 'support_budget' });
    expect((await supportFull.gate(AiUsagePurpose.ASSISTANT, COMPANY)).allowed).toBe(true);

    const globalFull = harness({ controls: { globalBudgetCents: 130 }, spend }).service;
    expect(await globalFull.gate(AiUsagePurpose.ASSISTANT, COMPANY)).toEqual({ allowed: false, reason: 'global_budget' });
    expect(await globalFull.gate(AiUsagePurpose.SUPPORT, COMPANY)).toEqual({ allowed: false, reason: 'global_budget' });
  });

  it('counts what the CRM spends on leads against the assistant budget', async () => {
    const service = harness({ controls: { assistantBudgetCents: 100 }, spend: { ASSISTANT: 400_000, CRM: 600_000 } }).service;
    expect(await service.gate(AiUsagePurpose.CRM, COMPANY)).toEqual({ allowed: false, reason: 'assistant_budget' });
    expect((await service.budgets()).find((b) => b.scope === 'assistant')).toMatchObject({ spentMicros: 1_000_000 });
  });

  it('uses SUPPORT_AI_MONTHLY_CAP_CENTS for support until an admin sets a support budget', async () => {
    const env = harness({ spend: { SUPPORT: 300_000 }, supportEnvCents: '20' }).service;
    expect(await env.gate(AiUsagePurpose.SUPPORT, COMPANY)).toEqual({ allowed: false, reason: 'support_budget' });
    expect((await env.budgets()).find((b) => b.scope === 'support')).toMatchObject({ capMicros: 200_000, source: 'env' });
    const set = harness({ controls: { supportBudgetCents: 1_000 }, spend: { SUPPORT: 300_000 }, supportEnvCents: '20' }).service;
    expect((await set.gate(AiUsagePurpose.SUPPORT, COMPANY)).allowed).toBe(true);
  });

  it('caches the settings, and forgets them on clearCache', async () => {
    const { service, prisma } = harness();
    await service.gate(AiUsagePurpose.ASSISTANT, COMPANY);
    await service.gate(AiUsagePurpose.ASSISTANT, COMPANY);
    expect(prisma.systemSetting.findUnique).toHaveBeenCalledTimes(2); // controls + tenant, once each
    service.clearCache();
    await service.gate(AiUsagePurpose.ASSISTANT, COMPANY);
    expect(prisma.systemSetting.findUnique).toHaveBeenCalledTimes(4);
  });
});

describe('AiGuardrailsService.tighten', () => {
  const resolved = { dailyRequestLimit: null, monthlyCostCentsLimit: 500, monthlyTokenLimit: null } as never;
  it('only ever lowers a tenant’s limits', () => {
    const { service } = harness();
    expect(service.tighten(resolved, { mode: 'reduced', monthlyCostCentsLimit: 900 }, { ...DEFAULT_AI_CONTROLS, reducedDailyRequests: 15 })).toMatchObject({ dailyRequestLimit: 15, monthlyCostCentsLimit: 500 });
    expect(service.tighten(resolved, { mode: 'normal', monthlyCostCentsLimit: 100 })).toMatchObject({ dailyRequestLimit: null, monthlyCostCentsLimit: 100 });
    // A zero cap would read as "no limit" downstream, so it becomes the smallest real cap.
    expect(service.tighten(resolved, { mode: 'normal', monthlyCostCentsLimit: 0 })).toMatchObject({ monthlyCostCentsLimit: 1 });
  });
});

describe('AiGuardrailsService.sendAlerts', () => {
  it('sends only the highest level reached for each budget and tenant cap, with the month in the key', async () => {
    const { service, notifications } = harness({
      controls: { globalBudgetCents: 100, assistantBudgetCents: 200, supportBudgetCents: 1_000 },
      tenant: { mode: 'normal', monthlyCostCentsLimit: 50 },
      spend: { ASSISTANT: 900_000, SUPPORT: 50_000 },
    });
    const sent = await service.sendAlerts(undefined, new Date('2026-12-05T10:00:00Z'));
    // global: $0.95 of $1 = 95% → 85; assistant: $0.90 of $2 = 45% → none; support 5% → none; tenant $0.90 of $0.50 → 100.
    expect(sent).toEqual([
      { scope: 'global', threshold: 85 },
      { scope: `tenant:${COMPANY}`, threshold: 100 },
    ]);
    const keys = notifications.dispatch.mock.calls.map((c) => (c as unknown as [{ notificationKey: string; severity: string; emailImmediate: boolean }])[0]);
    expect(keys.map((k) => [k.notificationKey, k.severity, k.emailImmediate])).toEqual([
      ['ai_budget:global:85:2026-12', 'HIGH', true],
      [`ai_tenant_cap:${COMPANY}:100:2026-12`, 'CRITICAL', true],
    ]);
    // Messages say it is an estimate and carry no message text.
    expect(JSON.stringify(notifications.dispatch.mock.calls)).toContain('estimated');
  });
});
