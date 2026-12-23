import type { EmployeeStatus, PayType, Prisma, SalaryComponentType } from '@prisma/client';
import { componentMonthPay, daysWithoutPay, employedDays, type PayMonth } from './month-pay';
import { paidDays, type PayLineSpan } from './pay-lines';

export type NotCalculatedReason = 'NO_PAY_LINES' | 'HOURLY' | 'LEFT_WITHOUT_LAST_DAY' | 'LAST_DAY_IN_PAST';

export type NotCalculated = { employeeId: string; name: string; employeeCode: string; reason: NotCalculatedReason };

/** Someone in the run whose earnings leave employed days of the month without pay. */
export type PayGap = { employeeId: string; name: string; employeeCode: string; unpaidDays: number };

export type RunEmployee = {
  id: string;
  name: string;
  employeeCode: string;
  status: EmployeeStatus;
  isActive: boolean;
  payType: PayType;
  joiningDate: Date | null;
  exitDate: Date | null;
};

export type RunPayLine = PayLineSpan & {
  employeeId: string;
  componentId: string;
  amount: Prisma.Decimal;
  /** Per month or per hour, as it was when the line was typed. */
  payType: PayType;
  component: { name: string; type: SalaryComponentType };
};

export type CalculatedLine = { componentId: string; name: string; type: SalaryComponentType; amount: Prisma.Decimal };

export function groupBy<T>(rows: T[], keyOf: (row: T) => string): Map<string, T[]> {
  const groups = new Map<string, T[]>();
  for (const row of rows) {
    const group = groups.get(keyOf(row));
    if (group) group.push(row);
    else groups.set(keyOf(row), [row]);
  }
  return groups;
}

function calculateLines(lines: RunPayLine[], employee: RunEmployee, month: PayMonth): CalculatedLine[] {
  return [...groupBy(lines, (line) => line.componentId).values()].flatMap((ofComponent) => {
    const amount = componentMonthPay(ofComponent, employee, month);
    const { componentId, component } = ofComponent[0];
    return amount ? [{ componentId, name: component.name, type: component.type, amount }] : [];
  });
}

const isEarning = (line: RunPayLine) => line.component.type === 'EARNING';

/** Why the run cannot pay someone, null when it can, or 'NOT_IN_MONTH' when they do not belong in it at all. */
function reasonLeftOut(employee: RunEmployee, lines: RunPayLine[], month: PayMonth): NotCalculatedReason | 'NOT_IN_MONTH' | null {
  const countsIn = (span: ReturnType<typeof employedDays>) => lines.filter((line) => span && paidDays(line, span));
  const employed = employedDays(employee, month);
  if (!employed) {
    // Someone hired again whose old last day was left in place. People who joined after the month have no days here.
    const working = employee.isActive && employee.status === 'ACTIVE';
    return working && countsIn(employedDays({ ...employee, exitDate: null }, month)).length ? 'LAST_DAY_IN_PAST' : 'NOT_IN_MONTH';
  }
  const counting = countsIn(employed);
  if ((employee.status === 'EXITED' || !employee.isActive) && !employee.exitDate) {
    return counting.length ? 'LEFT_WITHOUT_LAST_DAY' : 'NOT_IN_MONTH';
  }
  // Hours are not recorded yet, so an amount per hour cannot be calculated.
  if (counting.length ? counting.some((line) => line.payType === 'HOURLY') : employee.payType === 'HOURLY') return 'HOURLY';
  return counting.some(isEarning) ? null : 'NO_PAY_LINES';
}

/**
 * Who a month's run pays, with their calculated lines, who it leaves out and why, and who it pays for only some of
 * their days.
 *
 * Everyone employed on at least one day of the month belongs in the run, people who have left since included. Someone
 * marked as left (exited or archived) with no last day, or at work with a last day in the past, cannot be calculated;
 * they are reported only while they still have pay in the month, or every person who ever left would be listed each time.
 */
export function selectRunStaff(employees: RunEmployee[], payLines: RunPayLine[], month: PayMonth) {
  const linesOf = groupBy(payLines, (line) => line.employeeId);
  const included: { employee: RunEmployee; lines: CalculatedLine[] }[] = [];
  const notCalculated: NotCalculated[] = [];
  const payGaps: PayGap[] = [];

  for (const employee of employees) {
    const lines = linesOf.get(employee.id) ?? [];
    const reason = reasonLeftOut(employee, lines, month);
    if (reason === 'NOT_IN_MONTH') continue;
    const person = { employeeId: employee.id, name: employee.name, employeeCode: employee.employeeCode };
    if (reason) {
      notCalculated.push({ ...person, reason });
      continue;
    }
    included.push({ employee, lines: calculateLines(lines, employee, month) });
    const unpaidDays = daysWithoutPay(lines.filter(isEarning), employee, month);
    if (unpaidDays) payGaps.push({ ...person, unpaidDays });
  }
  return { included, notCalculated, payGaps };
}

export type RunStaff = ReturnType<typeof selectRunStaff>;
