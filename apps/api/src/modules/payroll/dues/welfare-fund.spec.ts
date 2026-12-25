import { Prisma } from '@prisma/client';
import { parseDay } from '../pay-lines';
import { welfareFundCounts, type WelfareLaw, type WelfarePerson } from './welfare-fund';

const LAW: WelfareLaw = { month: 12, people: 5, days: 30, supervisorUpTo: 15000 };

const person = (employeeId: string, { joined, left, wages = 18000, ...more }: Partial<WelfarePerson> & { joined?: string; left?: string; wages?: number | string } = {}): WelfarePerson => ({
  employeeId, joiningDate: parseDay(joined ?? '2024-03-04'), exitDate: left ? parseDay(left) : null, legalGroup: 'WORKER', employmentType: 'FULL_TIME', apprentice: false,
  fullMonthlyWages: new Prisma.Decimal(wages), shareTaken: true, ...more,
});
const four = ['a', 'b', 'c', 'd'].map((id) => person(id));
const everybody = () => true;
const counts = (...people: WelfarePerson[]) => welfareFundCounts(people, 2026, LAW, everybody);
/** Why one more person is left out, or null. */
const reason = (more: Parameters<typeof person>[1]) => counts(...four, person('e', more))!.leftOutPeople[0]?.reason ?? null;

describe('the counts for the welfare fund', () => {
  it('has everybody, who is left out, and from whom the share was taken or not', () => {
    const people = [...four, person('e', { shareTaken: false }), person('f', { legalGroup: 'MANAGER', shareTaken: false }), person('g', { apprentice: true, shareTaken: false })];
    expect(counts(...people)).toEqual({
      total: 7, leftOut: 2, notRecovered: 1, recovered: 4,
      leftOutPeople: [{ employeeId: 'f', reason: 'MANAGER' }, { employeeId: 'g', reason: 'APPRENTICE' }],
    });
  });

  it('leaves out managers, supervisors above the limit, apprentices and part-time people', () => {
    expect(reason({ legalGroup: 'MANAGER' })).toBe('MANAGER');
    expect(reason({ legalGroup: 'SUPERVISOR', wages: '15000.01' })).toBe('SUPERVISOR');
    expect(reason({ legalGroup: 'SUPERVISOR', wages: 15000 })).toBeNull();
    expect(reason({ apprentice: true })).toBe('APPRENTICE');
    expect(reason({ employmentType: 'PART_TIME' })).toBe('PART_TIME');
  });

  it('counts everybody else, also without a group', () => {
    expect(reason({ legalGroup: null, wages: 90000 })).toBeNull();
    expect(reason({ legalGroup: 'TRAVELLING' })).toBeNull();
    expect(reason({ employmentType: 'CONTRACT' })).toBeNull();
    expect(reason({ joiningDate: null })).toBeNull();
  });

  it('needs so many days of employment, the last day included', () => {
    expect(reason({ joined: '2026-12-02' })).toBeNull();
    expect(reason({ joined: '2026-12-03' })).toBe('TOO_FEW_DAYS');
  });

  it('is about the people of the last day: whoever left before it does not count', () => {
    expect(counts(...four, person('e', { left: '2026-12-31' }))!.total).toBe(5);
    expect(counts(...four, person('e', { left: '2026-12-30' }))!.total).toBe(4);
    expect(counts(...four, person('e', { joined: '2025-01-01' }), person('f', { joined: '2027-01-01' }))!.total).toBe(5);
  });
});

describe('whether the fund is for a company', () => {
  it('is decided by everybody, also when not everybody is counted', () => {
    const people = [...four, person('e', { legalGroup: 'SUPERVISOR', wages: 40000 })];
    expect(welfareFundCounts(people, 2026, LAW, ({ employeeId }) => employeeId !== 'e')).toEqual({ total: 4, leftOut: 0, notRecovered: 0, recovered: 4, leftOutPeople: [] });
    expect(counts(...people)).toEqual({ total: 5, leftOut: 1, notRecovered: 0, recovered: 4, leftOutPeople: [{ employeeId: 'e', reason: 'SUPERVISOR' }] });
  });

  it('is not with fewer people, or with none', () => {
    expect(counts()).toBeNull();
    expect(counts(...four)).toBeNull();
  });

  it('is when there were enough on one day of the 12 months, also with people who are left out', () => {
    expect(counts(...four, person('e', { left: '2026-01-01', legalGroup: 'MANAGER' }))).toMatchObject({ total: 4, leftOut: 0 });
    expect(counts(...four, person('e', { joined: '2026-05-10', left: '2026-05-10' }))).toMatchObject({ total: 4 });
    expect(counts(...four, person('e', { left: '2025-12-31' }))).toBeNull();
  });

  it('is not when they were never there on the same day', () => {
    expect(counts(...four.slice(1), person('e', { left: '2026-06-30' }), person('f', { joined: '2026-07-01' }))).toBeNull();
    expect(counts(...four.slice(1), person('e', { left: '2026-07-01' }), person('f', { joined: '2026-07-01' }))).not.toBeNull();
  });

  it('looks at the 12 months before another month too', () => {
    const june = { ...LAW, month: 6 };
    expect(welfareFundCounts([...four, person('e', { left: '2025-07-01' })], 2026, june, everybody)).toMatchObject({ total: 4 });
    expect(welfareFundCounts([...four, person('e', { left: '2025-06-30' })], 2026, june, everybody)).toBeNull();
  });
});
