import { describe, expect, it } from 'vitest';
import { actionText, changeText } from './history-text';

describe('a line of the history in words', () => {
  it('says that joiners and leavers were exported, for which days and how many people', () => {
    expect(actionText('STAFF_EXPORTED')).toBe('Joiners and leavers exported');
    const changes = [{ field: 'period', from: null, to: '2026-12-01 to 2026-12-24' }, { field: 'employeeCount', from: null, to: '3' }];
    expect(changes.map((change) => changeText(change, 'STAFF_EXPORTED'))).toEqual(['Period: 1 Dec 2026 to 24 Dec 2026', 'Employee count: 3']);
  });

  it('leaves the month of a payroll run as it is', () => {
    expect(changeText({ field: 'period', from: null, to: '2026-12' }, 'RUN_EXPORTED')).toBe('Period: 2026-12');
  });
});
