import { isSameAsNow, type MonthNow } from './month-now';

const person = (id: string) => ({ id }) as MonthNow['included'][number]['person'];
const now = (included: [id: string, hash: string | null][], left: string[] = []): Pick<MonthNow, 'included' | 'left'> => ({
  included: included.map(([id, hash]) => ({ person: person(id), hash, lines: [], notes: [], statutory: {} as MonthNow['included'][number]['statutory'] })),
  left: left.map((id) => ({ person: person(id), problem: { code: 'HOURS_MISSING', text: 'No hours', link: '/' } })),
});
const stored = (...payslips: [id: string, hash: string | null][]) => payslips.map(([employeeId, calcHash]) => ({ employeeId, calcHash }));

describe('whether the stored payslips are those of now', () => {
  it('asks for the same people with the same payslips', () => {
    const both = now([['asha', 'a'], ['bala', 'b']]);
    expect(isSameAsNow(both, stored(['bala', 'b'], ['asha', 'a']))).toBe(true);
    for (const other of [stored(['asha', 'a']), stored(['asha', 'a'], ['bala', 'x']), stored(['asha', 'a'], ['bala', 'b'], ['chitra', 'c'])]) expect(isSameAsNow(both, other)).toBe(false);
  });

  it('leaves out a payslip without a hash only while its person has a problem', () => {
    const places = stored(['asha', 'a'], ['devi', null]);
    expect(isSameAsNow(now([['asha', 'a']], ['devi']), places)).toBe(true);
    // Nothing is wrong any more, so calculating writes the payslip.
    expect(isSameAsNow(now([['asha', 'a'], ['devi', 'd']]), places)).toBe(false);
    // Devi belongs to another run now, so calculating takes the place away.
    expect(isSameAsNow(now([['asha', 'a']]), places)).toBe(false);
    // The problem came after the calculation, so calculating takes the lines away.
    expect(isSameAsNow(now([['asha', 'a']], ['devi']), stored(['asha', 'a'], ['devi', 'd']))).toBe(false);
  });

  it('is never so while nobody has chosen where the days come from', () => {
    expect(isSameAsNow(now([['asha', null]]), stored(['asha', null]))).toBe(false);
  });
});
