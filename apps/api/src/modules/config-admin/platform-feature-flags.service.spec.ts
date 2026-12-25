import { FEATURE_NEEDS, type WorkflowFeature } from '../../common/workflow-engine/ops/feature-flags.service';
import type { RequestUser } from '../../common/types/request-user';
import { PlatformFeatureFlagsService } from './platform-feature-flags.service';

jest.mock('../platform/platform-once', () => ({ runOnce: async (_prisma: unknown, _args: unknown, work: () => Promise<unknown>) => ({ replayed: false, value: await work() }) }));

const change = { reason: 'Pilot', requestId: 'r-1' };

describe('a part of the product that needs others', () => {
  const setup = (...on: WorkflowFeature[]) => {
    const flags = {
      list: jest.fn(async () => (['hr-people', 'hr-attendance', 'hr-notice', 'simulation'] as const).map((feature) => ({ feature, enabled: on.includes(feature) }))),
      setEnabled: jest.fn(async () => ({})),
    };
    const service = new PlatformFeatureFlagsService({ company: { findUnique: async () => ({ id: 'c1' }) } } as never, flags as never, { logPlatformAction: jest.fn() } as never);
    const set = (feature: WorkflowFeature, enabled: boolean) =>
      service.set('c1', feature, enabled, { id: 'admin' } as RequestUser, change).then(() => 'done', (error: Error) => error.message);
    return { flags, set };
  };

  // Stands for a part like leave, which needs attendance and the settings.
  beforeEach(() => { FEATURE_NEEDS['hr-notice'] = ['hr-people', 'hr-attendance']; });
  afterEach(() => { delete FEATURE_NEEDS['hr-notice']; });

  it('is switched on only after them', async () => {
    const nothing = setup();
    expect(await nothing.set('hr-notice', true)).toBe('Switch on hr-people and hr-attendance first. hr-notice does not work without.');
    expect(await setup('hr-people').set('hr-notice', true)).toBe('Switch on hr-attendance first. hr-notice does not work without.');
    expect(nothing.flags.setEnabled).not.toHaveBeenCalled();

    const both = setup('hr-people', 'hr-attendance');
    expect(await both.set('hr-notice', true)).toBe('done');
    expect(both.flags.setEnabled).toHaveBeenCalledWith('c1', 'hr-notice', true);
  });

  it('keeps them on while it is on itself', async () => {
    const all = setup('hr-people', 'hr-attendance', 'hr-notice');
    expect(await all.set('hr-people', false)).toBe('Switch off hr-notice first. Without hr-people it does not work.');
    expect(all.flags.setEnabled).not.toHaveBeenCalled();
    expect(await all.set('hr-notice', false)).toBe('done');
    expect(await setup('hr-people', 'hr-attendance').set('hr-people', false)).toBe('done');
  });

  it('leaves every other switch as it is', async () => {
    for (const enabled of [true, false]) expect(await setup().set('simulation', enabled)).toBe('done');
  });
});
