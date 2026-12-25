import { FEATURE_NEEDS, type WorkflowFeature } from '../../common/workflow-engine/ops/feature-flags.service';
import type { RequestUser } from '../../common/types/request-user';
import { PlatformFeatureFlagsService } from './platform-feature-flags.service';

/** The answers there are already, by the number of the request. */
const mockAnswers = new Map<string, unknown>();
jest.mock('../platform/platform-once', () => ({
  runOnce: async (_prisma: unknown, { requestId }: { requestId: string }, work: () => Promise<unknown>) =>
    (mockAnswers.has(requestId) ? { replayed: true, value: mockAnswers.get(requestId) } : { replayed: false, value: await work() }),
}));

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

  // hr-notice stands for a part that needs two others.
  beforeEach(() => { FEATURE_NEEDS['hr-notice'] = ['hr-people', 'hr-attendance']; });
  afterEach(() => {
    delete FEATURE_NEEDS['hr-notice'];
    mockAnswers.clear();
  });

  it('is switched on only after them', async () => {
    const nothing = setup();
    expect(await nothing.set('hr-notice', true)).toBe('Switch on hr-people and hr-attendance first. hr-notice does not work otherwise.');
    expect(await setup('hr-people').set('hr-notice', true)).toBe('Switch on hr-attendance first. hr-notice does not work otherwise.');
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

  it('can be switched off, and what it needs switched on, while it is on alone', async () => {
    expect(await setup('hr-notice').set('hr-notice', false)).toBe('done');
    expect(await setup('hr-notice').set('hr-people', true)).toBe('done');
  });

  it('gives a repeated request its answer again, also when a part it needs has gone off since', async () => {
    mockAnswers.set(change.requestId, {});
    const { flags, set } = setup();
    expect(await set('hr-notice', true)).toBe('done');
    expect(flags.setEnabled).not.toHaveBeenCalled();
  });

  it('leaves every other switch as it is', async () => {
    for (const enabled of [true, false]) expect(await setup().set('simulation', enabled)).toBe('done');
  });
});
