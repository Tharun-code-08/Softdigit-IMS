import { Injectable } from '@nestjs/common';
import { EmployeeSecretKind, StaffPhoneState } from '@prisma/client';
import { isPayHiddenFrom } from '../../common/auth/hidden-pay';
import { HrOffice, hrRefusal } from '../../common/auth/hr-office.service';
import { holdsPermission } from '../../common/auth/permission-catalog';
import type { RequestUser } from '../../common/types/request-user';
import { businessDate } from '../../common/utils/business-date';
import { requireCompanyId } from '../../common/utils/shop-scope';
import { companyTimeZone } from '../../common/utils/tenant-today';
import { FeatureFlagsService } from '../../common/workflow-engine/ops/feature-flags.service';
import { PrismaService } from '../../prisma/prisma.service';
import { AttendanceService } from '../attendance/attendance.service';
import { checkInRuleOn } from '../attendance/check-in-rule';
import { countToday } from '../attendance/today';
import { NoticePeopleService } from '../hr-notice/notice-people.service';
import { byName, type Named } from '../hr-setup-list/setup-facts';
import type { SetupLineDto } from '../hr-setup-list/setup-list.dto';
import { SetupListService } from '../hr-setup-list/setup-list.service';
import { formatDay } from '../payroll/pay-lines';
import { PayrollService } from '../payroll/payroll.service';
import { StaffLoginsService, type StaffLoginState } from '../staff-logins/staff-logins.service';
import { listOf, peopleCounts, soonAfter, worksOn } from './home-facts';
import type { HomeDto, HomeTodayDto } from './home.dto';
import { OwnerHomeService } from './owner-home.service';

const HAS_LOGIN: StaffLoginState[] = ['JOINED', 'OTHER_LOGIN'];

/**
 * What HR and the Owner see first. Each block asks the part it is about and is worked out each time. A block that is switched off
 * or that the caller may not see is null, never a zero. Somebody whose pay is hidden is in these blocks only for the Owner. The
 * numbers of today count everybody, like the attendance page.
 */
@Injectable()
export class HomeService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly flags: FeatureFlagsService,
    private readonly hrOffice: HrOffice,
    private readonly setupList: SetupListService,
    private readonly logins: StaffLoginsService,
    private readonly noticePeople: NoticePeopleService,
    private readonly payroll: PayrollService,
    private readonly attendance: AttendanceService,
    private readonly ownerHome: OwnerHomeService,
  ) {}

  async home(user: RequestUser): Promise<HomeDto> {
    const companyId = requireCompanyId(user);
    const office = await this.hrOffice.rulesFor(user);
    // Refused here and not by the permission of the route, so that the website can tell this refusal from others and open another page.
    if (!may(user, 'employee:write') || !office.mayChangePeople) throw hrRefusal('PEOPLE_READ_ONLY', 'Home is for the people who may change staff records.');
    const now = new Date();
    const timeZone = await companyTimeZone(this.prisma, companyId);
    const today = businessDate(now, timeZone);
    const everybody = await this.everybody(companyId);
    const shown = everybody.filter((person) => !isPayHiddenFrom(user, person));
    const working = worksOn(shown, today);
    const ids = working.map(({ id }) => id);
    const lines = await this.setupList.list(user);
    const [attendance, phoneApp, documents, notice, notReady, owner] = await Promise.all([
      this.flags.isEnabled(companyId, 'hr-attendance'),
      this.phoneApp(companyId, ids),
      may(user, 'employee:private') ? this.documents(companyId, working, today) : null,
      this.notice(user, companyId, new Map(shown.map((person) => [person.id, person])), today),
      may(user, 'payroll:read') && may(user, 'employee:private') ? this.notReady(user, companyId, ids, today) : null,
      office.isOwner && may(user, 'payroll:read') && may(user, 'employee:private') ? this.ownerHome.blocks(user, { companyId, now, timeZone, everybody }) : null,
    ]);
    return {
      date: formatDay(today), at: now.toISOString(),
      owner: owner && { ...owner, leaverLogins: openLogins(lines) },
      attendance, setup: missing(lines), people: peopleCounts(working, today), phoneApp, documents, notice, notReady,
    };
  }

  /** Counts the rows of the attendance page, so both say the same. */
  async today(user: RequestUser, shopId?: string): Promise<HomeTodayDto> {
    const now = new Date();
    const date = formatDay(businessDate(now, await companyTimeZone(this.prisma, requireCompanyId(user))));
    return { date, at: now.toISOString(), ...countToday(await this.attendance.ofDay(user, { date, shopId })) };
  }

  private everybody(companyId: string) {
    return this.prisma.employee.findMany({
      where: { companyId },
      orderBy: [{ name: 'asc' }, { id: 'asc' }],
      select: { id: true, name: true, status: true, isActive: true, joiningDate: true, exitDate: true, dateOfBirth: true, phone: true, payHiddenAt: true },
    });
  }

  private async phoneApp(companyId: string, ids: string[]): Promise<HomeDto['phoneApp']> {
    if (!(await this.flags.isEnabled(companyId, 'hr-app-logins'))) return null;
    const [states, phones] = await Promise.all([
      this.logins.statesOf(companyId, ids),
      this.prisma.staffPhone.findMany({ where: { companyId, employeeId: { in: ids }, state: StaffPhoneState.WAITING, forgottenAt: null }, select: { employeeId: true } }),
    ]);
    const isIn = (id: string, ...wanted: StaffLoginState[]) => wanted.includes(states.get(id) ?? 'NOT_INVITED');
    const count = (...wanted: StaffLoginState[]) => ids.filter((id) => isIn(id, ...wanted)).length;
    return {
      joined: count(...HAS_LOGIN), invited: count('INVITED'), expired: count('EXPIRED'), notInvited: count('NOT_INVITED'), blocked: count('BLOCKED'),
      phonesWaiting: phones.filter(({ employeeId }) => isIn(employeeId, ...HAS_LOGIN, 'BLOCKED')).length,
    };
  }

  private async documents(companyId: string, working: Named[], today: Date): Promise<HomeDto['documents']> {
    const ending = await this.prisma.hrDocument.findMany({
      where: { companyId, employeeId: { in: working.map(({ id }) => id) }, deletedAt: null, endsOn: { lte: soonAfter(today) } },
      orderBy: [{ endsOn: 'asc' }, { id: 'asc' }],
      select: { employeeId: true, endsOn: true },
    });
    const over = ending.filter(({ endsOn }) => endsOn! < today).length;
    const byId = new Map(working.map((person) => [person.id, person]));
    const people = [...new Set(ending.flatMap(({ employeeId }) => byId.get(employeeId) ?? []))];
    return { over, soon: ending.length - over, people: listOf(people) };
  }

  private async notice(user: RequestUser, companyId: string, shown: ReadonlyMap<string, { dateOfBirth: Date | null }>, today: Date): Promise<HomeDto['notice']> {
    if (!(await this.flags.isEnabled(companyId, 'hr-notice'))) return null;
    const open = await this.noticePeople.stillOpen(user);
    if (!open.notice) return null;
    const those = (people: Named[]) => people.filter(({ id }) => shown.has(id));
    const notAgreed = those(open.notAgreed);
    const lines = await this.prisma.hrPersonCheckInRule.findMany({ where: { companyId, employeeId: { in: notAgreed.map(({ id }) => id) } }, select: { employeeId: true, validFrom: true, way: true, outside: true } });
    // HR has acted once another way of checking in holds, or is entered for a later day.
    const byPhone = ({ id }: Named) => {
      const theirs = lines.filter(({ employeeId }) => employeeId === id).map((line) => ({ ...line, shopIds: [] }));
      return checkInRuleOn(theirs, shown.get(id)!.dateOfBirth, today).way === 'PHONE' && !theirs.some(({ validFrom, way }) => validFrom > today && way !== 'PHONE');
    };
    return { unread: those(open.unread).length, notAgreed: listOf(notAgreed.filter(byPhone)), accountAfterNo: listOf(those(open.accountAfterNo)) };
  }

  private async notReady(user: RequestUser, companyId: string, ids: string[], today: Date): Promise<HomeDto['notReady']> {
    const [withoutAccount, withoutPay] = await Promise.all([
      this.prisma.employee.findMany({
        where: {
          companyId, id: { in: ids }, secrets: { none: { kind: EmployeeSecretKind.BANK_ACCOUNT } },
          AND: [{ OR: [{ bankAccountNumber: null }, { bankAccountNumber: '' }] }, { OR: [{ upiId: null }, { upiId: '' }] }],
        },
        select: { id: true, name: true },
      }),
      this.payroll.withoutPayOn(user, today),
    ]);
    return { withoutAccount: listOf(withoutAccount.sort(byName)), withoutPay: listOf(withoutPay.sort(byName)) };
  }
}

const may = (user: RequestUser, permission: string) => holdsPermission(user.permissions ?? [], permission);

function missing(lines: SetupLineDto[]): HomeDto['setup'] {
  const count = lines.filter(({ state }) => state === 'MISSING').length;
  return count ? { missing: count } : null;
}

function openLogins(lines: SetupLineDto[]): { text: string; to: string } | null {
  const line = lines.find(({ key, state }) => key === 'leaverLogins' && state !== 'DONE');
  return line ? { text: line.text, to: line.to } : null;
}
