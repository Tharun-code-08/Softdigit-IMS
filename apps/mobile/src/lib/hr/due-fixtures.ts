import type { Due, DueFile, DueInBooks, DuePayment } from './due-types';

/** Dues for the tests, as the server sends them. */
export const payment = (more: Partial<DuePayment> = {}): DuePayment => ({ id: 'pay-1', paidOn: '2027-02-10', amount: '4000.00', interest: '12.00', fee: '0.00', challan: 'CH-1', by: 'Meena Iyer', at: '2027-02-10T06:00:00.000Z', takenBack: null, ...more });
export const pfDue = (more: Partial<Due> = {}): Due => ({
  id: 'PF-2027-01', kind: 'PF', month: '2027-01', dueOn: '2027-02-15', dueByLaw: '2027-02-15', movedReason: null, version: 3, waits: false, inOwnersRun: 0, amount: '9320.00',
  lines: [{ name: "Employees' share", amount: '4320.00' }, { name: 'Admin charge', amount: '500.00' }], paid: '4000.00', state: 'PART', payments: [payment()], openFiles: [{ what: 'MONTH', ownerOnly: false, people: 2 }], files: [], ...more,
});
/** Professional tax of a half-year, with two lines for one place. */
export const taxDue = (more: Partial<Due> = {}): Due => pfDue({
  id: 'PROFESSIONAL-2026-10', kind: 'PROFESSIONAL_TAX', month: '2026-10', amount: '2240.00', paid: '0.00', state: 'OPEN', payments: [], openFiles: [],
  lines: [
    { name: 'Madurai', amount: '690.00', placeId: 'm', place: 'Madurai', dueOn: '2027-03-31' }, { name: 'Madurai, not taken from the pay', amount: '1250.00', placeId: 'm', place: 'Madurai', dueOn: '2027-03-31' },
    { name: 'Melur', amount: '300.00', placeId: 'v', place: 'Melur', dueOn: '2027-02-15' },
  ], ...more,
});
export const inBooks = (more: Partial<DueInBooks> = {}): DueInBooks => ({ notThere: false, notBooked: '0.00', noPay: '0.00', mustKnow: null, ...more });
export const pfFile = (more: Partial<DueFile> = {}): DueFile => ({ id: 'f1', what: 'MONTH', ownerOnly: false, people: 2, by: 'Meena Iyer', at: '2027-02-11T06:00:00.000Z', approvedOn: null, ...more });
