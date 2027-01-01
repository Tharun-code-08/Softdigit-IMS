import { describe, expect, it } from 'vitest';
import { filtersIn, filtersText, historyKinds, type HistoryReader } from './history-filters';

const reader = (patch: Partial<HistoryReader> = {}): HistoryReader => ({ seesPay: true, seesRights: true, seesLeave: true, ...patch });
const names = (patch?: Partial<HistoryReader>, asked?: string) => historyKinds(reader(patch), asked).map(({ value }) => value);

describe('the kinds of changes', () => {
  it('are those that the person can see something of', () => {
    expect(names()).toEqual(['employee', 'login', 'pay', 'run', 'rights', 'setup', 'leave']);
    expect(names({ seesPay: false })).toEqual(['employee', 'login', 'rights', 'setup', 'leave']);
    expect(names({ seesRights: false, seesLeave: false })).toEqual(['employee', 'login', 'pay', 'run', 'setup']);
  });

  it('have leave while it is not known, when a link asks for it', () => {
    expect(names({ seesLeave: undefined })).not.toContain('leave');
    expect(names({ seesLeave: undefined }, 'leave')).toContain('leave');
    expect(names({ seesLeave: false }, 'leave')).not.toContain('leave');
  });
});

describe('the filters in the address', () => {
  const kinds = historyKinds(reader({ seesPay: false }));

  it('leave out what is no day, and a kind that is not for this person', () => {
    expect(filtersIn({ kind: 'setup', from: '2026-12-01', to: '2026-12-24', person: 'e1' }, kinds)).toEqual({ employeeId: 'e1', kind: 'setup', from: '2026-12-01', to: '2026-12-24' });
    expect(filtersIn({ kind: 'pay', from: '2026-02-30', to: 'soon', person: '' }, kinds)).toEqual({ employeeId: undefined, kind: undefined, from: undefined, to: undefined });
  });

  it.each([
    [{}, 'All changes'],
    [{ kind: 'employee', from: '2026-12-01' }, 'Staff details, from 1 Dec 2026'],
    [{ to: '2026-12-24' }, 'All changes, until 24 Dec 2026'],
    [{ from: '2026-12-01', to: '2026-12-24' }, 'All changes, 1 Dec 2026 to 24 Dec 2026'],
    [{ kind: 'login', from: '2026-12-24', to: '2026-12-24' }, 'App logins, 24 Dec 2026'],
  ])('%j in words', (address, words) => {
    expect(filtersText(filtersIn(address, kinds), kinds)).toBe(words);
  });
});
