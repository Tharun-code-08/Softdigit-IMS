import { ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { AuditAction, Prisma } from '@prisma/client';
import { HrOffice } from '../../common/auth/hr-office.service';
import { holdsPermission } from '../../common/auth/permission-catalog';
import { lockEmployee } from '../../common/auth/staff-phones';
import type { RequestUser } from '../../common/types/request-user';
import { requireCompanyId } from '../../common/utils/shop-scope';
import { companyToday } from '../../common/utils/tenant-today';
import { PrismaService } from '../../prisma/prisma.service';
import { AuditService } from '../audit/audit.service';
import { recordHrChange, type HrChange } from '../employees/hr-history';
import { assertOpen, loadOpenDays, shareMonths } from '../hr-setup/month-lock';
import { assertOpenDay, firstOpenDay, refused } from '../hr-setup/refusals';
import { shopOn } from '../hr-setup/roster-day';
import { versionOn } from '../hr-setup/shift-times';
import { formatDay, parseDay } from '../payroll/pay-lines';
import { isUnder18 } from './check-in-rule';
import type { PersonCheckInRuleDto, PersonCheckInRulesDto, SetCheckInRuleDto } from './check-in-rules.dto';

type Tx = Prisma.TransactionClient;
type Who = { companyId: string; employeeId: string };

const LINE = { shops: { orderBy: [{ shop: { shopName: 'asc' } }, { shopId: 'asc' }], select: { shop: { select: { id: true, shopName: true } } } } } satisfies Prisma.HrPersonCheckInRuleInclude;
type Line = Prisma.HrPersonCheckInRuleGetPayload<{ include: typeof LINE }>;
type Shown = Pick<PersonCheckInRuleDto, 'way' | 'shops' | 'outside'>;

/** What counts without a line, as in check-in-rule.ts. */
const WITHOUT_LINE: Shown = { way: 'PHONE', shops: [], outside: false };

/** How each person checks in, from a day on: by phone and where, or not at all. */
@Injectable()
export class CheckInRulesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly hrOffice: HrOffice,
  ) {}

  async of(user: RequestUser, employeeId: string): Promise<PersonCheckInRulesDto> {
    const companyId = requireCompanyId(user);
    const [employee, today] = await Promise.all([
      this.prisma.employee.findFirst({
        where: { id: employeeId, companyId },
        select: { dateOfBirth: true, shopId: true, homeShops: { select: { validFrom: true, shopId: true } }, checkInRules: { orderBy: { validFrom: 'asc' }, include: LINE } },
      }),
      companyToday(this.prisma, companyId),
    ]);
    if (!employee) throw noEmployee();
    const { dateOfBirth, homeShops, checkInRules: lines } = employee;
    // Somebody an older server saved has no line for their shop.
    const homeId = homeShops.length ? shopOn({ homeShops }, today) : employee.shopId;
    const home = homeId && (await this.prisma.shop.findFirst({ where: { id: homeId, companyId }, select: { id: true, shopName: true } }));
    const now = versionOn(lines, today);
    const seesReason = holdsPermission(user.permissions ?? [], 'employee:write');
    const firstDay = firstOpenDay(today);
    return {
      now: now ? shown(now, seesReason) : null,
      coming: lines.filter(({ validFrom }) => validFrom > today).map((line) => shown(line, seesReason)),
      earlier: lines.filter(({ validFrom }) => now && validFrom < now.validFrom && validFrom >= firstDay).map((line) => shown(line, seesReason)),
      under18: isUnder18(dateOfBirth, today),
      birthDateKnown: dateOfBirth !== null,
      homeShop: home ? { id: home.id, name: home.shopName } : null,
    };
  }

  async set(user: RequestUser, employeeId: string, dto: SetCheckInRuleDto): Promise<PersonCheckInRuleDto> {
    if (dto.way !== 'PHONE' && dto.shopIds.length) throw refused('shopIds', 'Choose other shops only for somebody who checks in by phone.');
    if (dto.way !== 'PHONE' && dto.outside) throw refused('outside', 'Allow this only for somebody who checks in by phone.');
    const from = parseDay(dto.from);
    const { rule, changes } = await this.locked(user, employeeId, async (tx, who, today) => {
      assertOpenDay('from', dto.from, today, (await loadOpenDays(tx, who.companyId, today)).open);
      await assertOpen(tx, who.companyId, [employeeId], [{ from, to: null }]);
      // Also a closed one: a rule may name it already.
      if ((await tx.shop.count({ where: { companyId: who.companyId, id: { in: dto.shopIds } } })) !== dto.shopIds.length) throw refused('shopIds', 'One of the shops was not found. Choose the shops again.');

      const before = await this.lineOn(tx, who, from);
      const same = before?.validFrom.getTime() === from.getTime() ? before : undefined;
      const { way, shopIds, outside, reason } = dto;
      const shops = shopIds.map((shopId) => ({ shopId, companyId: who.companyId }));
      // A second line for the same day replaces the first one.
      const line = same
        ? await tx.hrPersonCheckInRule.update({ where: { id: same.id }, data: { way, outside, reason, shops: { deleteMany: {}, create: shops } }, include: LINE })
        : await tx.hrPersonCheckInRule.create({ data: { ...who, validFrom: from, way, outside, reason, shops: { create: shops } }, include: LINE });
      const rule = shown(line, true);
      const changed = ruleChanges(before && shown(before, true), rule);
      if (same && !changed.length && same.reason === reason) return { rule, changes: [] };
      const changes = [...changed, { field: 'from', from: null, to: dto.from }];
      await recordHrChange(tx, user, { action: 'CHECK_IN_RULE_SET', employeeId, changes, reason });
      return { rule, changes };
    });
    if (changes.length) await this.log(user, AuditAction.UPDATE, employeeId, 'CHECK_IN_RULE_SET', changes);
    return rule;
  }

  /** Only a line that has not started: people have checked in by the others. */
  async takeBack(user: RequestUser, employeeId: string, id: string): Promise<{ ok: true }> {
    const changes = await this.locked(user, employeeId, async (tx, who, today) => {
      const line = await tx.hrPersonCheckInRule.findFirst({ where: { id, ...who }, include: LINE });
      if (!line) throw new NotFoundException('This change was not found. It may have been taken back already.');
      if (line.validFrom <= today) throw new ConflictException('This way of checking in has started. Set another one from today or a later day instead.');
      await tx.hrPersonCheckInRule.delete({ where: { id } });
      const instead = await this.lineOn(tx, who, line.validFrom);
      const changes = [...ruleChanges(shown(line, true), instead && shown(instead, true)), { field: 'from', from: formatDay(line.validFrom), to: null }];
      await recordHrChange(tx, user, { action: 'CHECK_IN_RULE_TAKEN_BACK', employeeId, changes });
      return changes;
    });
    await this.log(user, AuditAction.DELETE, employeeId, 'CHECK_IN_RULE_TAKEN_BACK', changes);
    return { ok: true };
  }

  /** One change at a time for a person, and none while one of their check-ins is judged. */
  private async locked<T>(user: RequestUser, employeeId: string, work: (tx: Tx, who: Who, today: Date) => Promise<T>): Promise<T> {
    const companyId = requireCompanyId(user);
    const office = await this.hrOffice.rulesFor(user);
    office.assertMayChangePeople();
    return this.prisma.$transaction(async (tx) => {
      await shareMonths(tx, companyId);
      const employee = await lockEmployee(tx, companyId, employeeId);
      if (!employee) throw noEmployee();
      // "No check-in needed" makes every day a paid one, so nobody sets it for themselves.
      office.assertNotOwn(employee);
      return work(tx, { companyId, employeeId }, await companyToday(tx, companyId));
    });
  }

  /** The line that holds on a day. */
  private lineOn(tx: Tx, who: Who, day: Date): Promise<Line | null> {
    return tx.hrPersonCheckInRule.findFirst({ where: { ...who, validFrom: { lte: day } }, orderBy: { validFrom: 'desc' }, include: LINE });
  }

  /** Without the reason, which only people with employee:write may read. */
  private log(user: RequestUser, action: AuditAction, employeeId: string, event: string, changes: HrChange[]) {
    return this.audit.logTenant(user, { action, entityType: 'CHECK_IN_RULE', entityId: employeeId, newValues: { event, changes } });
  }
}

const noEmployee = () => new NotFoundException('Employee not found.');

const shown = ({ id, way, outside, validFrom, reason, shops }: Line, seesReason: boolean): PersonCheckInRuleDto => ({
  id, way, outside, from: formatDay(validFrom), reason: seesReason ? reason : null, shops: shops.map(({ shop }) => ({ id: shop.id, name: shop.shopName })),
});

/** What differs between two rules. The shops are compared by id: two can have the same name. */
function ruleChanges(before: Shown | null, after: Shown | null): HrChange[] {
  const [old, now] = [before ?? WITHOUT_LINE, after ?? WITHOUT_LINE];
  const ids = ({ shops }: Shown) => shops.map(({ id }) => id).sort().join();
  const names = ({ shops }: Shown) => shops.map(({ name }) => name).join(', ') || 'none';
  return [
    ...(old.way === now.way ? [] : [{ field: 'way', from: old.way, to: now.way }]),
    ...(ids(old) === ids(now) ? [] : [{ field: 'shops', from: names(old), to: names(now) }]),
    ...(old.outside === now.outside ? [] : [{ field: 'outside', from: String(old.outside), to: String(now.outside) }]),
  ];
}
