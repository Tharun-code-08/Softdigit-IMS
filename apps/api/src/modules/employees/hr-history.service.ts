import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { holdsPermission } from '../../common/auth/permission-catalog';
import { TenantContext } from '../../common/tenant/tenant-context';
import type { RequestUser } from '../../common/types/request-user';
import { startOfDayIn } from '../../common/utils/business-date';
import { buildMeta, clampTake } from '../../common/utils/pagination';
import { requireCompanyId } from '../../common/utils/shop-scope';
import { companyTimeZone } from '../../common/utils/tenant-today';
import { PrismaService } from '../../prisma/prisma.service';
import { HISTORY_FIELDS, PAY_FIELDS, PRIVATE_FIELDS } from './employees.service';
import type { HrAction, HrChange, LoginAction, RightsAction, SetupAction } from './hr-history';
import type { HrHistoryKind, ListHrHistoryDto } from './hr-history.dto';

type RecordAction = Extract<HrAction, 'EMPLOYEE_ADDED' | 'EMPLOYEE_CHANGED'>;
type PayAction = Extract<HrAction, `PAY${string}` | 'COMPONENT_CHANGED'>;
type RunAction = Extract<HrAction, `RUN_${string}`>;

const RECORD: RecordAction[] = ['EMPLOYEE_ADDED', 'EMPLOYEE_CHANGED'];
// Records, so the type check fails here when an action is added without deciding who may see it.
const PAY = Object.keys({
  PAY_SET: 1, PAY_ENDED: 1, PAY_TAKEN_OUT: 1, COMPONENT_CHANGED: 1, PAYSLIP_LINE_ADDED: 1, PAYSLIP_LINE_REMOVED: 1,
} satisfies Record<PayAction, 1>);
const RUN = Object.keys({ RUN_REVIEW: 1, RUN_APPROVED: 1, RUN_RETURNED: 1, RUN_PAID: 1 } satisfies Record<RunAction, 1>);
const LOGIN = Object.keys({
  LOGIN_INVITED: 1, LOGIN_NUMBER_CORRECTED: 1, LOGIN_INVITATION_CANCELLED: 1, LOGIN_CODE_SHOWN: 1, LOGIN_JOINED: 1, LOGIN_CODE_USED: 1,
  LOGIN_BLOCKED: 1, LOGIN_UNBLOCKED: 1, LOGIN_RESET: 1, PHONE_NEW: 1, PHONE_APPROVED: 1, PHONE_SIGNED_OUT: 1,
} satisfies Record<LoginAction, 1>);
const RIGHTS = Object.keys({ HR_INVITED: 1, HR_INVITATION_CANCELLED: 1, HR_JOINED: 1, HR_GIVEN: 1, HR_TAKEN: 1, SALARIES_ALLOWED: 1, SALARIES_REFUSED: 1 } satisfies Record<RightsAction, 1>);
const SETUP = Object.keys({
  SHOP_RULES_CHANGED: 1, SHIFT_ADDED: 1, SHIFT_RENAMED: 1, SHIFT_TIMES_CHANGED: 1, SHIFT_CHANGE_TAKEN_BACK: 1, SHIFT_ARCHIVED: 1, SHIFT_RESTORED: 1,
  HOLIDAY_ADDED: 1, HOLIDAY_CHANGED: 1, HOLIDAY_REMOVED: 1, USUAL_SHIFT_SET: 1, USUAL_SHIFT_TAKEN_BACK: 1, ROSTER_DAYS_CHANGED: 1,
  CHECK_IN_RULE_SET: 1, CHECK_IN_RULE_TAKEN_BACK: 1, SETTING_SET: 1, SETTING_TAKEN_BACK: 1, DEPARTMENT_ADDED: 1, DEPARTMENT_CHANGED: 1,
} satisfies Record<SetupAction, 1>);

/** What people do themselves. After a reset their login is no longer of this company, but the employee still is. */
const OWN = new Set<string>(['LOGIN_JOINED', 'LOGIN_CODE_USED', 'PHONE_NEW'] satisfies LoginAction[]);
/** A phone that the setting approved counts as approved by the person who used it. */
const isOwn = (action: string, changes: HrChange[]) => OWN.has(action) || (action === 'PHONE_APPROVED' && changes.some(({ field }) => field === 'setting'));

const payFields = new Set<string>(PAY_FIELDS);
const privateFields = new Set<string>(PRIVATE_FIELDS);
/** Fields whose value is an id, shown by name. */
const NAMED = { departmentId: 'department', shopId: 'shop', reportsToId: 'employee', userId: 'person' } as const;

/**
 * Who changed what in HR. A line holds salaries and (masked) bank numbers beside ordinary fields, so each field is left
 * out without the right to it, and a line with nothing left is not listed or counted. Only fields and actions named here
 * are ever shown: an unknown one stays hidden.
 */
@Injectable()
export class HrHistoryService {
  constructor(private readonly prisma: PrismaService) {}

  async list(user: RequestUser, query: ListHrHistoryDto) {
    const companyId = requireCompanyId(user);
    const take = clampTake(query.take);
    const seesPay = holdsPermission(user.permissions ?? [], 'payroll:read');
    const seesPrivate = holdsPermission(user.permissions ?? [], 'employee:private');
    const fields = new Set([...HISTORY_FIELDS, ...PRIVATE_FIELDS].filter((field) => (seesPay || !payFields.has(field)) && (seesPrivate || !privateFields.has(field))));

    const kinds: Record<HrHistoryKind, Prisma.HrHistoryWhereInput[]> = {
      employee: [
        // The list of changes holds at least one field this person may see.
        { action: { in: RECORD }, OR: [...fields].map((field) => ({ changes: { array_contains: [{ field }] } })) },
        ...(seesPrivate ? [{ action: 'NUMBER_SHOWN' }] : []),
      ],
      login: [{ action: { in: LOGIN } }],
      pay: seesPay ? [{ action: { in: PAY } }] : [],
      run: seesPay ? [{ action: { in: RUN } }] : [],
      rights: [{ action: { in: RIGHTS } }],
      setup: [{ action: { in: SETUP } }],
    };
    const allowed = query.kind ? kinds[query.kind] : Object.values(kinds).flat();
    if (!allowed.length) return { data: [], meta: { nextCursor: null, limit: take, hasMore: false } };

    const zone = query.from || query.to ? await companyTimeZone(this.prisma, companyId) : undefined;
    const rows = await this.prisma.hrHistory.findMany({
      where: {
        companyId,
        ...(query.employeeId ? { employeeId: query.employeeId } : {}),
        ...(zone ? { createdAt: { ...(query.from ? { gte: startOfDayIn(query.from, zone) } : {}), ...(query.to ? { lt: startOfDayIn(nextDay(query.to), zone) } : {}) } } : {}),
        AND: [{ OR: allowed }],
      },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: take + 1,
      ...(query.cursor ? { cursor: { id: query.cursor }, skip: 1 } : {}),
    });
    const { items, meta } = buildMeta(rows, take);

    const shown = items.map((row) => {
      const changes = (Array.isArray(row.changes) ? row.changes : []) as HrChange[];
      const record = (RECORD as string[]).includes(row.action);
      return { row, changes: record ? changes.filter((change) => fields.has(change.field as never)) : changes };
    });
    const names = await this.namesFor(companyId, shown);
    const named = ({ field, from, to }: HrChange) => {
      const kind = NAMED[field as keyof typeof NAMED];
      const name = (value: string | null | undefined) => (kind && value ? (names[kind].get(value) ?? 'No longer available') : (value ?? null));
      return { field, from: name(from), to: name(to) };
    };
    return {
      data: shown.map(({ row, changes }) => ({
        id: row.id,
        at: row.createdAt.toISOString(),
        action: row.action,
        by: names.user.get(row.actorId) ?? (isOwn(row.action, changes) && row.employeeId ? names.employee.get(row.employeeId) : undefined) ?? (row.action === 'HR_JOINED' ? names.person.get(row.actorId) : undefined) ?? 'A former user',
        employee: row.employeeId ? { id: row.employeeId, name: names.employee.get(row.employeeId) ?? 'Employee' } : null,
        runId: row.runId,
        changes: changes.map(named),
        reason: row.reason,
      })),
      meta,
    };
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
