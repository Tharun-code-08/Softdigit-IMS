import { beforeEach, describe, expect, it } from 'vitest';
import { addMonths, daysInMonth, formatLength, formatRange, formatRupees, formatWeek, mondayOf } from '../data/dates';
import * as server from './sample-server';

beforeEach(() => server.resetSample());

describe('the rules the real server has to keep', () => {
  it('a locked month refuses entries by hand and approved corrections', () => {
    server.lockMonth('2026-12');
    expect(() => server.enterByHand({ employeeId: 'EMP-00012', date: '2026-12-22', from: '09:00', to: '18:00', reason: 'Phone broken' })).toThrow('December 2026 is locked');
    const correction = server.listRequests().find((request) => request.kind === 'correction' && request.status === 'waiting')!;
    expect(() => server.decideRequest({ id: correction.id, decision: 'approved', comment: '' })).toThrow(/is locked/);
    expect(() => server.lockMonth('2026-12')).toThrow('already locked');
  });

  it('a request is decided once', () => {
    const [request] = server.listRequests().filter((item) => item.status === 'waiting');
    server.decideRequest({ id: request.id, decision: 'approved', comment: '' });
    expect(() => server.decideRequest({ id: request.id, decision: 'rejected', comment: 'No' })).toThrow('already decided');
  });

  it('payslips change until the run is approved, and building again drops lines added by hand', () => {
    const line = { month: '2026-12', employeeId: 'EMP-00011', name: 'Advance', kind: 'deduction', amount: '1,200.50' } as const;
    const net = () => server.payrollRun('2026-12').payslips.find((payslip) => payslip.employeeId === 'EMP-00011')!.net;
    expect(() => server.sendForReview('2026-12')).toThrow('Build the payslips first.');
    server.buildPayslips('2026-12');
    const before = net();
    server.addPayslipLine(line);
    expect(net()).toBe(before - 1200.5);
    server.buildPayslips('2026-12');
    expect(net()).toBe(before);
    expect(() => server.addPayslipLine({ ...line, amount: '0' })).toThrow('at least 0.01');
    server.sendForReview('2026-12');
    server.approveRun('2026-12');
    expect(() => server.addPayslipLine(line)).toThrow('moved on');
    expect(() => server.buildPayslips('2026-12')).toThrow('moved on');
  });

  it('a run is approved only by someone who may', () => {
    server.resetSample('payroll-no-approval');
    expect(() => server.approveRun('2026-12')).toThrow('Approving is for the Owner, an Admin or the Accountant.');
  });

  it('a part that is not ready cannot be turned on', () => {
    expect(() => server.setPart({ id: 'statutory', on: true })).toThrow('not ready yet');
  });
});

describe('dates and money', () => {
  it('does the month and week arithmetic', () => {
    expect(addMonths('2026-12', 1)).toBe('2027-01');
    expect(daysInMonth('2028-02')).toBe(29);
    expect(mondayOf('2026-12-27')).toBe('2026-12-21');
  });

  it('writes them the way the design does', () => {
    expect(formatRange('2026-12-24', '2026-12-26')).toBe('24 to 26 Dec');
    expect(formatRange('2026-12-31', '2026-12-31')).toBe('31 Dec');
    expect(formatWeek('2026-12-28')).toBe('28 Dec to 3 Jan 2027');
    expect(formatLength(90)).toBe('1 h 30 min');
    expect(formatRupees(254400)).toBe('₹2,54,400');
    expect(formatRupees(1200.5)).toBe('₹1,200.50');
  });
});
