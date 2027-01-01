import { describe, expect, it, vi } from 'vitest';
import {
  acceptedLines, acceptedOf, acceptedText, acceptInSteps, AT_ONCE, coverColumns, coverParts, COVERS_WORDS, coverSummary, fullMonthText, isForOwner, leftOutText, proposedFor, toChoose, type CoverColumns,
} from './cover-list';
import type { AcceptedPerson } from './employee-pay-types';
import type { CoverPerson } from './pay-types';

const LOW = '₹14,000 a month counts, at most ₹25,000.';
const WHY = '₹57,000 in half of April 2025 to March 2026: ₹930 by the rule of the towns.';
const person = (id: string, name: string, more: Partial<CoverPerson> = {}): CoverPerson => ({
  employee: { id, name, employeeCode: `EMP-${id}` }, version: 0, mayDecide: true, pay: '22000.00', wages: '14000.00', hours: null,
  pf: { now: null, open: { month: '2027-01', cover: 'PF_AND_PENSION', until: null, why: LOW, asksBefore: false } },
  esi: { now: null, until: null, open: { month: '2027-01', cover: 'IN', until: null, why: LOW, asksBefore: false } }, ...more,
});
const asha = person('e1', 'Asha Rao', { version: 2 });
const ravi = person('e2', 'Ravi Iyer', {
  pf: { now: null, open: { month: '2027-01', cover: null, until: null, why: 'Say whether this person was.', asksBefore: false } },
  esi: { now: null, until: null, open: { month: '2027-02', cover: 'OUT', until: null, why: LOW, asksBefore: false } },
});
const zubin = person('e3', 'Zubin Mehta', { pf: { now: 'PF_ONLY', open: null }, esi: { now: 'UNTIL_PERIOD_END', until: '2027-03-31', open: null } });
const decided = { pf: { now: 'PF_ONLY', open: null }, esi: { now: 'IN', until: null, open: null } } as const;
const tax = { halfYear: '2026-10-01', open: 'CONFIRM' as const, amount: 930, notBefore: null, why: WHY, link: null };
const bala = person('e4', 'Bala Kumar', { ...decided, tax });
const devi = person('e5', 'Devi Nair', { ...decided, tax: { ...tax, open: 'JOINED_LATER', amount: null, why: 'Joined on 18 November 2026.' } });

const ALL: CoverColumns = { pf: true, esi: true, tax: false, tellsEsi: true };
const summary = (one: CoverPerson, columns = ALL) => coverSummary(coverParts(one, columns));
const refusal = (status: number, message: string) => ({ response: { status, data: { success: false, error: { code: 'X', message } } } });
const noAnswer = { isAxiosError: true, message: 'Network Error', code: 'ERR_NETWORK' };

describe('a person on the page', () => {
  it('shows what has to be decided and why, or else what holds', () => {
    expect(coverParts(asha, ALL)).toEqual([
      { scheme: 'PF', now: 'Not decided yet', open: { title: 'From January 2027: in PF and in the pension scheme', why: LOW } },
      { scheme: 'ESI', now: 'Not decided yet', open: { title: 'From January 2027: in ESI', why: LOW } },
    ]);
    expect(summary(ravi)).toBe('PF: From January 2027: please decide\nESI: From February 2027: not in ESI');
    expect(summary(zubin)).toBe('PF: In PF, without pension\nESI: In ESI until 31 Mar 2027, then out');
    expect(summary(person('e6', 'Esha Nair', { pf: { now: null, open: null }, esi: { now: null, until: null, open: null } }))).toBe('PF: Nothing to decide\nESI: Nothing to decide');
  });

  it('has professional tax with its amount, a later month that stays, and the Owner where only they choose', () => {
    const columns = { ...ALL, tax: true };
    expect(summary(bala, columns)).toBe('Professional tax: October 2026 to March 2027: ₹930');
    expect(summary(devi, columns)).toBe('Professional tax: October 2026 to March 2027: please decide');
    const last = (one: CoverPerson) => coverParts(one, columns).slice(-1)[0];
    expect(last({ ...bala, tax: { ...tax, notBefore: '2027-03' } }).open?.why).toBe(`${WHY} Moved to March 2027.`);
    expect(last({ ...devi, tax: { ...tax, amount: null, why: 'Ask the Owner.', asksOwner: true } }).open).toEqual({ title: 'October 2026 to March 2027', why: 'Ask the Owner.' });
    expect(last({ ...bala, tax: null })).toEqual({ scheme: 'Professional tax', now: 'Nothing to decide', open: null });
  });

  it('tells nobody but the Owner and HR of ESI, of tax and of what is open', () => {
    const columns = { ...ALL, tellsEsi: false };
    expect(summary(person('e1', 'Asha Rao', { pf: { now: null, open: null }, esi: null }), columns)).toBe('PF: Not decided yet\nESI: Only the Owner and HR see this.');
  });

  it('has only what the company is registered for', () => {
    const covers = { month: '2027-01', open: 0, tellsEsi: true };
    expect(coverColumns({ pfRegistered: true, esiRegistered: null }, { ...covers, people: [asha] })).toEqual({ pf: true, esi: false, tax: false, tellsEsi: true });
    expect(coverColumns({ pfRegistered: false, esiRegistered: false }, { ...covers, people: [asha, bala] })).toEqual({ pf: false, esi: false, tax: true, tellsEsi: true });
    expect(coverColumns({ pfRegistered: true, esiRegistered: true }, { ...covers, tellsEsi: false, people: [{ ...bala, tax: null }] }).tax).toBe(false);
  });

  it('says of how many hours a full month is', () => {
    expect([fullMonthText(asha), fullMonthText({ pay: '18720.00', wages: '18720.00', hours: 208 }), fullMonthText({ pay: null, wages: null, hours: null })]).toEqual(['₹22,000, ₹14,000 counts', '₹18,720 for 208 hours, ₹18,720 counts', '—']);
  });

  it('leads to a decision only whoever may decide, and where something else is missing first', () => {
    expect([asha, ravi, zubin, bala, devi].map((one) => toChoose(one).onSalary)).toEqual([false, true, false, false, true]);
    expect(toChoose({ ...devi, tax: { ...tax, open: 'NOT_SAID', amount: null, link: '/hr/payroll/opening?month=2027-02' } })).toEqual({ onSalary: false, link: '/hr/payroll/opening?month=2027-02' });
    expect(toChoose({ ...devi, tax: { ...tax, amount: null, link: '/hr/payroll/opening', asksOwner: true } })).toEqual({ onSalary: false, link: null });
    expect(toChoose({ ...ravi, mayDecide: false })).toEqual({ onSalary: false, link: null });
    expect([isForOwner({ ...asha, mayDecide: false }, true), isForOwner({ ...asha, mayDecide: false }, false), isForOwner({ ...zubin, mayDecide: false }, true), isForOwner(asha, true)]).toEqual([true, false, false, false]);
  });
});

describe('accepting for many', () => {
  it('is for those with a proposal whom this person may decide about', () => {
    expect(proposedFor([asha, ravi, zubin, bala, devi, { ...asha, mayDecide: false }]).map(({ employee }) => employee.id)).toEqual(['e1', 'e2', 'e4']);
    // Nothing to pay can be proposed too.
    expect(proposedFor([{ ...bala, tax: { ...tax, amount: 0 } }])).toHaveLength(1);
  });

  it('sends each as it was shown, and the month only before the start', () => {
    expect([acceptedOf(asha, ''), acceptedOf(ravi, '')]).toEqual([
      { employeeId: 'e1', version: 2, pf: { month: '2027-01', cover: 'PF_AND_PENSION' }, esi: { month: '2027-01', cover: 'IN', until: null } },
      { employeeId: 'e2', version: 0, pf: null, esi: { month: '2027-02', cover: 'OUT', until: null } },
    ]);
    expect([acceptedOf(bala, '').tax, acceptedOf(bala, '2027-02').tax]).toEqual([{ halfYear: '2026-10-01', amount: 930 }, { halfYear: '2026-10-01', amount: 930, month: '2027-02' }]);
  });

  it('asks with the numbers, and says what each of them gets', () => {
    expect(acceptedText([asha, ravi].map((one) => acceptedOf(one, '')))).toBe('PF: 1 in, 0 out. ESI: 1 in, 1 out.');
    expect(acceptedText([bala, asha].map((one) => acceptedOf(one, '')))).toBe('PF: 1 in, 0 out. ESI: 1 in, 0 out. Professional tax: 1 person.');
    expect([acceptedLines(ravi), acceptedLines(bala)]).toEqual([['ESI. From February 2027: not in ESI'], ['Professional tax. October 2026 to March 2027: ₹930']]);
  });

  const many = (count: number): AcceptedPerson[] => Array.from({ length: count }, (_, index) => ({ employeeId: `p${index}`, version: 0, pf: null, esi: null }));
  const saveAll = async (some: readonly AcceptedPerson[]) => ({ saved: some.length, left: [] });

  it('goes in steps that the server takes, and counts them together', async () => {
    const send = vi.fn(saveAll);
    expect(await acceptInSteps(many(AT_ONCE + 1), send)).toEqual({ saved: AT_ONCE + 1, left: [], failure: '', isLost: false });
    expect(send.mock.calls.map(([some]) => some.length)).toEqual([AT_ONCE, 1]);
  });

  it('stays in its window only while surely nobody was saved', async () => {
    await expect(acceptInSteps(many(AT_ONCE + 1), vi.fn().mockRejectedValue(refusal(403, 'Not you.')))).rejects.toMatchObject({ response: { status: 403 } });
    expect(await acceptInSteps(many(2), async () => null)).toBeNull();
  });

  it('stops after a lost answer and sends nobody again: the list has to be read first', async () => {
    const send = vi.fn().mockRejectedValue(noAnswer);
    const end = await acceptInSteps(many(AT_ONCE + 1), send);
    expect([end?.saved, end?.isLost, send.mock.calls.length]).toEqual([0, true, 1]);
    expect(end && leftOutText(end, [])).toEqual({ title: 'No answer came back', lines: [`So nobody knows yet who was saved. ${COVERS_WORDS.seeList}`] });
  });

  it('says how far it came when a later step fails', async () => {
    const send = vi.fn().mockImplementationOnce(saveAll).mockRejectedValueOnce(refusal(403, 'Not you.'));
    const end = await acceptInSteps(many(AT_ONCE + 1), send);
    expect(end).toMatchObject({ saved: AT_ONCE, isLost: false });
    expect(end && leftOutText(end, [])).toEqual({ title: COVERS_WORDS.notAll, lines: [`Not you. ${COVERS_WORDS.seeList}`] });
    const nothing = await acceptInSteps(many(AT_ONCE + 1), vi.fn().mockImplementationOnce(saveAll).mockResolvedValueOnce(null));
    expect([nothing?.saved, nothing?.failure !== '']).toEqual([AT_ONCE, true]);
  });

  it('names everybody who was left out, with the reason', () => {
    const left = [{ employeeId: 'e2', text: 'Something else is proposed now. Load the list again.' }, { employeeId: 'e1', text: 'Meena changed this after you opened the page. Reload it.' }];
    expect(leftOutText({ saved: 0, left, failure: '', isLost: false }, [asha, ravi])).toEqual({
      title: 'Not saved for 2 people', lines: ['Ravi Iyer · EMP-e2: Something else is proposed now. Load the list again.', 'Asha Rao · EMP-e1: Meena changed this after you opened the page. Reload it.'],
    });
    expect(leftOutText({ saved: 2, left: [], failure: '', isLost: false }, [asha, ravi])).toBeNull();
  });
});
