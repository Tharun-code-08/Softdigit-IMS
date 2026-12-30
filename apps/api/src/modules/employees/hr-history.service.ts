import { Injectable } from '@nestjs/common';
import { Prisma, RoleName } from '@prisma/client';
import { HrOffice, isOwnerOrHr } from '../../common/auth/hr-office.service';
import { holdsPermission } from '../../common/auth/permission-catalog';
import { TenantContext } from '../../common/tenant/tenant-context';
import type { RequestUser } from '../../common/types/request-user';
import { startOfDayIn } from '../../common/utils/business-date';
import { buildMeta, clampTake } from '../../common/utils/pagination';
import { requireCompanyId } from '../../common/utils/shop-scope';
import { companyTimeZone } from '../../common/utils/tenant-today';
import { PrismaService } from '../../prisma/prisma.service';
import { LINE_FIELDS } from '../hr-job/job-lines';
import { dueInHistory, salaryMonthsOf } from '../payroll/dues/due-kinds';
import { ownersMonths, ownersPaidMonths } from '../payroll/dues/owners-months';
import { monthText } from '../payroll/pay-months';
import { runsNotThere } from '../payroll/seen-pay';
import { HISTORY_FIELDS, PAY_FIELDS, PRIVATE_FIELDS } from './employees.service';
import { ACCOUNT_ACTIONS, ACCOUNT_REQUESTS, DOCUMENT_ACTIONS, JOB_ACTIONS, OWNERS_FILES, PAY_REQUESTS, PAYMENT_STEPS, type AttendanceAction, type CoverAction, type FactsAction, type HrAction, type HrChange, type LeaveAction, type LoginAction, type MonthAction, type NoticeAction, type PermissionAction, type RightsAction, type SetupAction, type StaffAction } from './hr-history';
import type { HrHistoryKind, ListHrHistoryDto } from './hr-history.dto';

type RecordAction = Extract<HrAction, 'EMPLOYEE_ADDED' | 'EMPLOYEE_CHANGED'>;
const OF_THE_WHOLE_RUN = ['netTotal', 'paymentDate', 'paymentReference'];
/** Why somebody is in PF or not, is left out of a run, or why their money is held or came back, is for the Owner and HR alone. */
const withoutReason = (action: string, changes: HrChange[]) =>
  action === 'PAY_PF_SET' || (PAYMENT_STEPS as readonly string[]).includes(action) || (action.startsWith('PAY_INPUT_') && changes.some(({ field }) => field === 'hold' || field === 'leaveOut'));

type PayAction = Extract<HrAction, `PAY${string}` | 'COMPONENT_CHANGED'>;
type RunAction = Extract<HrAction, `RUN_${string}`>;

const RECORD: RecordAction[] = ['EMPLOYEE_ADDED', 'EMPLOYEE_CHANGED'];
// Records, so the type check fails here when an action is added without deciding who may see it.
const PAY = Object.keys({
  PAY_SET: 1, PAY_ENDED: 1, PAY_TAKEN_OUT: 1, COMPONENT_CHANGED: 1, PAY_HIDDEN: 1, PAY_SHOWN: 1, PAYSLIP_LINE_ADDED: 1, PAYSLIP_LINE_REMOVED: 1,
  PAYSLIP_RELEASED: 1, PAYSLIP_TAKEN_BACK: 1, PAYSLIP_DOWNLOADED: 1, PAYSLIP_EMAILED: 1,
  PAY_DUE_MOVED: 1, PAY_DUE_PAID: 1, PAY_DUE_PAYMENT_TAKEN_BACK: 1, PAY_DUE_FILE_MADE: 1, PAY_DUE_FILE_APPROVED: 1, PAY_DUE_LIST_MADE: 1, PAY_REPORT_EXPORTED: 1,
  PAY_SETUP_CHANGED: 1, PAY_PLACE_ADDED: 1, PAY_PLACE_REMOVED: 1, PAY_PLACE_CONFIRMED: 1, PAY_SHOP_PLACE_SET: 1, PAY_PART_ADDED: 1,
  PAYROLL_STARTED: 1, PAYROLL_START_TAKEN_BACK: 1, PAY_ACCOUNT_SET: 1, PAY_PF_SET: 1, PAY_ESI_SET: 1, PAY_TAX_SET: 1, PAY_TAX_LEFT: 1, PAY_INPUT_ADDED: 1, PAY_INPUT_TAKEN_OUT: 1,
  PAY_CHANGE_ASKED: 1, PAY_CHANGE_REFUSED: 1, PAY_OPENING_SET: 1, PAY_ADVANCE_GIVEN: 1, PAY_ADVANCE_CHANGED: 1, PAY_OWED_PAID_BACK: 1, PAY_OWED_CLOSED: 1, PAY_OWED_TAKEN_BACK: 1,
  PAYMENT_PAID: 1, PAYMENT_HELD: 1, PAYMENT_RELEASED: 1, PAYMENT_CAME_BACK: 1, PAYMENT_MISTAKE: 1, PAYMENT_FILE_MADE: 1, PAYMENT_SENT: 1, PAYMENT_BANK_REFUSED: 1,
  PAYMENT_NOT_PAID: 1, PAYMENT_BANK_RETURNED: 1, PAYMENT_BANK_CHECK: 1,
} satisfies Record<PayAction, 1>);
/** Lines with an amount that was added up from the pay of everybody of a month, or with how many people a file has, and where it stands. */
const DUE_AMOUNTS: Partial<Record<HrAction, readonly string[]>> = {
  PAY_DUE_PAID: ['amount', 'interest', 'fee'], PAY_DUE_PAYMENT_TAKEN_BACK: ['amount', 'interest', 'fee'], PAY_DUE_FILE_MADE: ['employeeCount'], PAY_DUE_FILE_APPROVED: ['employeeCount'],
};
const FACTS: FactsAction[] = ['PERSON_FACTS_SET'];
const STAFF = Object.keys({ STAFF_EXPORTED: 1 } satisfies Record<StaffAction, 1>);
const RUN = Object.keys({ RUN_REVIEW: 1, RUN_APPROVED: 1, RUN_RETURNED: 1, RUN_PAID: 1, RUN_EXPORTED: 1, RUN_DELETED: 1, RUN_MADE: 1 } satisfies Record<RunAction, 1>);
const LOGIN = Object.keys({
  LOGIN_INVITED: 1, LOGIN_NUMBER_CORRECTED: 1, LOGIN_INVITATION_CANCELLED: 1, LOGIN_CODE_SHOWN: 1, LOGIN_JOINED: 1, LOGIN_CODE_USED: 1,
  LOGIN_BLOCKED: 1, LOGIN_UNBLOCKED: 1, LOGIN_RESET: 1, LOGIN_CLOSED: 1, LOGIN_OPENED_AGAIN: 1, PHONE_NEW: 1, PHONE_APPROVED: 1, PHONE_SIGNED_OUT: 1,
} satisfies Record<LoginAction, 1>);
const RIGHTS = Object.keys({ HR_INVITED: 1, HR_INVITATION_CANCELLED: 1, HR_JOINED: 1, HR_GIVEN: 1, HR_TAKEN: 1, SALARIES_ALLOWED: 1, SALARIES_REFUSED: 1 } satisfies Record<RightsAction, 1>);
const NOTICE = Object.keys({ NOTICE_ON_PAPER: 1, BANK_YES_ON_PAPER: 1, BANK_YES_ENDED: 1 } satisfies Record<NoticeAction, 1>);
const SETUP = Object.keys({
  SHOP_RULES_CHANGED: 1, SHIFT_ADDED: 1, SHIFT_RENAMED: 1, SHIFT_TIMES_CHANGED: 1, SHIFT_CHANGE_TAKEN_BACK: 1, SHIFT_ARCHIVED: 1, SHIFT_RESTORED: 1,
  HOLIDAY_ADDED: 1, HOLIDAY_CHANGED: 1, HOLIDAY_REMOVED: 1, USUAL_SHIFT_SET: 1, USUAL_SHIFT_TAKEN_BACK: 1, ROSTER_DAYS_CHANGED: 1,
  CHECK_IN_RULE_SET: 1, CHECK_IN_RULE_TAKEN_BACK: 1, SETTING_SET: 1, SETTING_TAKEN_BACK: 1, DEPARTMENT_ADDED: 1, DEPARTMENT_CHANGED: 1,
  NOTICE_PUBLISHED: 1, NOTICE_TAKEN_BACK: 1,
} satisfies Record<SetupAction, 1>);
const ATTENDANCE = Object.keys({
  CHECK_INS_ACCEPTED: 1, CHECK_INS_REJECTED: 1, DAY_ENDS_CONFIRMED: 1, DAYS_CORRECTED: 1, CORRECTION_UNDONE: 1, CORRECTION_KEPT: 1, DAY_KEPT: 1,
  REQUEST_APPROVED: 1, REQUEST_REJECTED: 1, EXTRA_TIME_CONFIRMED: 1, HOLIDAY_WORK_SET: 1, HOLIDAY_WORK_TAKEN_BACK: 1, FACE_REGISTERED: 1, FACE_CONFIRMED: 1, FACE_ASKED_AGAIN: 1,
  MONTH_LOCKED: 1, MONTH_REOPENED: 1, PAID_DAY_CHANGED: 1, PAID_DAY_TAKEN_BACK: 1, LOCKED_DAY_KEPT: 1,
} satisfies Record<AttendanceAction | MonthAction, 1>);
const LEAVE = Object.keys({ LEAVE_TYPE_ADDED: 1, LEAVE_TYPE_CHANGED: 1, LEAVE_TYPE_ARCHIVED: 1, LEAVE_OPENING_SET: 1, LEAVE_DAYS_ADJUSTED: 1, LEAVE_FILED: 1, LEAVE_APPROVED: 1, LEAVE_REJECTED: 1, LEAVE_RECORDED: 1, LEAVE_CHANGED: 1, LEAVE_CANCELLED: 1, LEAVE_COUNTED_AGAIN: 1, LEAVE_YEAR_CONFIRMED: 1, LEAVE_PAID_OUT: 1, PERMISSION_FILED: 1, PERMISSION_APPROVED: 1, PERMISSION_REJECTED: 1, PERMISSION_RECORDED: 1, PERMISSION_CHANGED: 1, PERMISSION_CANCELLED: 1, PERMISSION_COUNTED_AGAIN: 1 } satisfies Record<LeaveAction | PermissionAction, 1>);

/** What people do themselves. After a reset their login is no longer of this company, but the employee still is. */
const OWN = new Set<string>(['LOGIN_JOINED', 'LOGIN_CODE_USED', 'PHONE_NEW', 'FACE_REGISTERED'] satisfies (LoginAction | AttendanceAction)[]);
/**
 * A phone that the setting approved counts as approved by the person who used it. A bank yes ends in the app, by the
 * person, or on a paper that HR enters: only the paper has a day of signature.
 */
const isOwn = (action: string, changes: HrChange[]) => {
  const has = (name: string) => changes.some(({ field }) => field === name);
  return OWN.has(action) || (action === 'PHONE_APPROVED' && has('setting')) || (action === 'BANK_YES_ENDED' && !has('signedOn'));
};

const payFields = new Set<string>(PAY_FIELDS);
const privateFields = new Set<string>(PRIVATE_FIELDS);

/** Decisions about ESI and the facts of a person are for the Owner and HR alone. */
const ONLY_FOR_HR: readonly string[] = ['PAY_ESI_SET', 'PAY_TAX_SET', 'PERSON_FACTS_SET'] satisfies (CoverAction | FactsAction)[];

/** Fields whose value is an id, shown by name. */
const NAMED = { departmentId: 'department', shopId: 'shop', reportsToId: 'employee', userId: 'person', confirmedBy: 'person' } as const;

/**
 * Who changed what in HR. A line holds salaries and (masked) bank numbers beside ordinary fields, so each field is left
 * out without the right to it, and a line with nothing left is not listed or counted. Only fields and actions named here
 * are ever shown: an unknown one stays hidden.
 */
@Injectable()
export class HrHistoryService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly hrOffice: HrOffice,
  ) {}

  async list(user: RequestUser, query: ListHrHistoryDto) {
    const companyId = requireCompanyId(user);
    const take = clampTake(query.take);
    const seesPay = holdsPermission(user.permissions ?? [], 'payroll:read');
    const seesPrivate = holdsPermission(user.permissions ?? [], 'employee:private');
    // As on the pages of attendance and leave.
    const { mayChangePeople } = await this.hrOffice.rulesFor(user);
    const seesAll = isOwnerOrHr(user);
    // What was only asked for or refused is for whoever may make the change, as on the pages of a person.
    const seesPayRequests = holdsPermission(user.permissions ?? [], 'payroll:manage');
    const seesAccountRequests = mayChangePeople && holdsPermission(user.permissions ?? [], 'employee:write');
    const isUntold = (action: string) => (!seesAll && ONLY_FOR_HR.includes(action)) || (!seesPayRequests && (PAY_REQUESTS as readonly string[]).includes(action));
    const fields = new Set([...HISTORY_FIELDS, ...LINE_FIELDS, ...PRIVATE_FIELDS].filter((field) => (seesPay || !payFields.has(field)) && (seesPrivate || !privateFields.has(field))));

    const hidden = await this.hiddenPay(user, companyId);
    const plainFields = new Set([...fields].filter((field) => !payFields.has(field) && !privateFields.has(field)));
    // The list of changes holds at least one field this person may see.
    const showsOne = (of: Set<string>) => [...of].map((field) => ({ changes: { array_contains: [{ field }] } }));
    // A line about no employee counts as well: "not in" alone would drop it.
    const notHidden: Prisma.HrHistoryWhereInput = hidden.ids.length ? { OR: [{ employeeId: null }, { employeeId: { notIn: hidden.ids } }] } : {};

    const kinds: Record<HrHistoryKind, Prisma.HrHistoryWhereInput[]> = {
      employee: [
        { action: { in: [...JOB_ACTIONS, ...STAFF] } },
        { action: { in: RECORD }, AND: [notHidden, { OR: showsOne(fields) }] },
        ...(hidden.ids.length ? [{ action: { in: RECORD }, employeeId: { in: hidden.ids }, OR: showsOne(plainFields) }] : []),
        ...(seesPrivate ? [{ action: { in: ['NUMBER_SHOWN', ...DOCUMENT_ACTIONS, ...ACCOUNT_ACTIONS, ...(seesAccountRequests ? ACCOUNT_REQUESTS : [])] }, ...notHidden }] : []),
        { action: { in: NOTICE } },
      ],
      login: [{ action: { in: LOGIN } }],
      pay: seesPay ? [{ action: { in: [...PAY, ...FACTS].filter((action) => !isUntold(action)) }, ...notHidden }] : [],
      run: seesPay ? [{ action: { in: RUN }, ...notHidden }] : [],
      rights: [{ action: { in: RIGHTS } }],
      setup: [{ action: { in: mayChangePeople ? [...SETUP, ...ATTENDANCE] : SETUP } }],
      leave: mayChangePeople ? [{ action: { in: LEAVE } }] : [],
    };
    const allowed = query.kind ? kinds[query.kind] : Object.values(kinds).flat();
    if (!allowed.length) return { data: [], meta: { nextCursor: null, limit: take, hasMore: false } };

    const notThere = hidden.ids.length ? await this.runsNotThere(user, companyId) : new Set<string>();
    const zone = query.from || query.to ? await companyTimeZone(this.prisma, companyId) : undefined;
    const rows = await this.prisma.hrHistory.findMany({
      where: {
        companyId,
        // In the query and not afterwards, so that no page has a gap that tells of such a line.
        ...(user.role === RoleName.OWNER ? {} : { ownerOnly: false }),
        ...(notThere.size ? { OR: [{ runId: null }, { runId: { notIn: [...notThere] } }] } : {}),
        ...(query.employeeId ? { employeeId: query.employeeId } : {}),
        ...(zone ? { createdAt: { ...(query.from ? { gte: startOfDayIn(query.from, zone) } : {}), ...(query.to ? { lt: startOfDayIn(nextDay(query.to), zone) } : {}) } } : {}),
        AND: [{ OR: allowed }],
      },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: take + 1,
      ...(query.cursor ? { cursor: { id: query.cursor }, skip: 1 } : {}),
    });
    const { items, meta } = buildMeta(rows, take);

    const withHidden = await this.runsWithHiddenPay(hidden, companyId, items);
    const isDue = (action: string) => action in DUE_AMOUNTS;
    const [ownersOnly, ownersPaid] = user.role !== RoleName.OWNER && items.some(({ action }) => isDue(action))
      ? await Promise.all([ownersMonths(this.prisma, companyId), ownersPaidMonths(this.prisma, companyId)]) : [new Set<string>(), new Set<string>()];
    const shown = items.map((row) => {
      const changes = (Array.isArray(row.changes) ? row.changes : []) as HrChange[];
      const due = isDue(row.action) ? dueInHistory(changes) : null;
      const isOwners = !!due && (salaryMonthsOf(due).some((month) => ownersOnly.has(monthText(month))) || (due.kind === 'INCOME_TAX' && ownersPaid.has(monthText(due.period))));
      const mayShow = ({ field }: HrChange) => {
        if (OWNERS_FILES.includes(field)) return user.role === RoleName.OWNER;
        if ((RECORD as string[]).includes(row.action)) return (row.employeeId && hidden.ids.includes(row.employeeId) ? plainFields : fields).has(field as never);
        // The total from before somebody was hidden, less the total after it, is their pay. The last day and its reference can be theirs too, and what is due for PF and ESI gives it away.
        const isOld = hidden.since && row.createdAt < hidden.since;
        if ((isOld || isOwners) && DUE_AMOUNTS[row.action as HrAction]?.includes(field)) return false;
        const holdsHidden = isOld || (row.runId && withHidden.has(row.runId));
        return !(OF_THE_WHOLE_RUN.includes(field) && RUN.includes(row.action) && holdsHidden);
      };
      return { row, changes: changes.filter(mayShow), reason: !seesAll && withoutReason(row.action, changes) ? null : row.reason };
    });
    const names = await this.namesFor(companyId, shown);
    const named = ({ field, from, to }: HrChange) => {
      const kind = NAMED[field as keyof typeof NAMED];
      const name = (value: string | null | undefined) => (kind && value ? (names[kind].get(value) ?? 'No longer available') : (value ?? null));
      return { field, from: name(from), to: name(to) };
    };
    return {
      data: shown.map(({ row, changes, reason }) => ({
        id: row.id,
        at: row.createdAt.toISOString(),
        action: row.action,
        by: names.user.get(row.actorId) ?? (isOwn(row.action, changes) && row.employeeId ? names.employee.get(row.employeeId) : undefined) ?? (row.action === 'HR_JOINED' ? names.person.get(row.actorId) : undefined) ?? 'A former user',
        employee: row.employeeId ? { id: row.employeeId, name: names.employee.get(row.employeeId) ?? 'Employee' } : null,
        runId: row.runId,
        changes: changes.map(named),
        reason,
      })),
      meta,
    };
  }

  /** Also those that are deleted, when their deletion is told to the Owner alone. */
  private async runsNotThere(user: RequestUser, companyId: string): Promise<Set<string>> {
    const [there, deleted] = await Promise.all([
      runsNotThere(this.prisma, user, { companyId }),
      this.prisma.hrHistory.findMany({ where: { companyId, action: 'RUN_DELETED', ownerOnly: true, runId: { not: null } }, select: { runId: true } }),
    ]);
    return new Set([...there, ...deleted.map(({ runId }) => runId!)]);
  }

  /** Whose pay this person may not see, and since when the last of them is hidden. Nobody's for the Owner. */
  private async hiddenPay(user: RequestUser, companyId: string): Promise<{ ids: string[]; since: Date | null }> {
    if (user.role === RoleName.OWNER) return { ids: [], since: null };
    const people = await this.prisma.employee.findMany({ where: { companyId, payHiddenAt: { not: null } }, select: { id: true, payHiddenAt: true }, orderBy: { payHiddenAt: 'desc' } });
    return { ids: people.map(({ id }) => id), since: people[0]?.payHiddenAt ?? null };
  }

  /** Runs that still hold hidden pay: from before the mark, or built by an older server after it. */
  private async runsWithHiddenPay(hidden: { ids: string[] }, companyId: string, rows: { runId: string | null }[]): Promise<Set<string>> {
    const runIds = [...new Set(rows.flatMap(({ runId }) => runId ?? []))];
    if (!hidden.ids.length || !runIds.length) return new Set();
    const payslips = await this.prisma.payslip.findMany({ where: { companyId, runId: { in: runIds }, employeeId: { in: hidden.ids } }, select: { runId: true } });
    return new Set(payslips.map(({ runId }) => runId));
  }

  /** Names of everybody and everything on one page, read inside the company. */
  private async namesFor(companyId: string, lines: { row: { actorId: string; employeeId: string | null }; changes: HrChange[] }[]) {
    const ids = { department: new Set<string>(), shop: new Set<string>(), employee: new Set<string>(), user: new Set<string>(), person: new Set<string>() };
    for (const { row, changes } of lines) {
      ids.user.add(row.actorId);
      if (row.employeeId) ids.employee.add(row.employeeId);
      for (const { field, from, to } of changes) {
        const kind = NAMED[field as keyof typeof NAMED];
        if (kind) for (const value of [from, to]) if (value) ids[kind].add(value);
      }
    }
    const within = (set: Set<string>) => ({ in: [...set] });
    const [departments, shops, employees, users, people] = await Promise.all([
      this.prisma.department.findMany({ where: { companyId, id: within(ids.department) }, select: { id: true, name: true } }),
      this.prisma.shop.findMany({ where: { companyId, id: within(ids.shop) }, select: { id: true, shopName: true } }),
      this.prisma.employee.findMany({ where: { companyId, id: within(ids.employee) }, select: { id: true, name: true } }),
      this.prisma.user.findMany({ where: { id: within(ids.user) }, select: { id: true, name: true } }),
      // Whose rights were changed, or who was named as the contact person: shown also when their login here ended. The ids come from this company's own lines.
      TenantContext.runWithSystemAccess(() => this.prisma.user.findMany({ where: { id: within(ids.person) }, select: { id: true, name: true } })),
    ]);
    return {
      department: new Map(departments.map((d) => [d.id, d.name])),
      shop: new Map(shops.map((s) => [s.id, s.shopName])),
      employee: new Map(employees.map((e) => [e.id, e.name])),
      user: new Map(users.map((u) => [u.id, u.name])),
      person: new Map(people.map((p) => [p.id, p.name])),
    };
  }
}

const nextDay = (day: string) => new Date(Date.parse(`${day}T00:00:00.000Z`) + 86_400_000).toISOString().slice(0, 10);
