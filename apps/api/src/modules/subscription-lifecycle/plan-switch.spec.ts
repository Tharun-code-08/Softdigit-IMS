import { applyDuePlanSwitches } from './plan-switch';

describe('applyDuePlanSwitches', () => {
  it('moves due workspaces to their pending plan in one statement and returns their ids', async () => {
    const now = new Date('2027-06-01T00:00:00Z');
    const queryRaw = jest.fn().mockResolvedValue([{ id: 'c1' }, { id: 'c2' }]);
    await expect(applyDuePlanSwitches({ $queryRaw: queryRaw } as never, now)).resolves.toEqual(['c1', 'c2']);
    expect(queryRaw).toHaveBeenCalledTimes(1);
    const [strings, at] = queryRaw.mock.calls[0] as [TemplateStringsArray, Date];
    const sql = strings.join('?');
    expect(at).toBe(now);
    expect(sql).toContain('SET subscription_plan = pending_plan');
    expect(sql).toContain('pending_plan = NULL');
    // Only what has a scheduled switch that has come due.
    expect(sql).toContain('pending_plan IS NOT NULL');
    expect(sql).toContain('plan_switch_at <=');
  });

  it('returns nothing when nothing is due', async () => {
    await expect(applyDuePlanSwitches({ $queryRaw: jest.fn().mockResolvedValue([]) } as never)).resolves.toEqual([]);
  });
});
