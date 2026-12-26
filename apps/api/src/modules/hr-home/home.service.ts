import { Injectable } from '@nestjs/common';
import { EmployeeSecretKind, StaffPhoneState } from '@prisma/client';
import { isPayHiddenFrom } from '../../common/auth/hidden-pay';
import { HrOffice, hrRefusal, type HrRules } from '../../common/auth/hr-office.service';
import { holdsPermission } from '../../common/auth/permission-catalog';
import type { RequestUser } from '../../common/types/request-user';
import { businessDate } from '../../common/utils/business-date';
import { requireCompanyId } from '../../common/utils/shop-scope';
import { companyTimeZone } from '../../common/utils/tenant-today';
import { FeatureFlagsService } from '../../common/workflow-engine/ops/feature-flags.service';
import { PrismaService } from '../../prisma/prisma.service';
import { AttendanceService } from '../attendance/attendance.service';
import { waitsForAnotherWay } from '../attendance/check-in-rule';
import { countToday } from '../attendance/today';
import { NoticePeopleService } from '../hr-notice/notice-people.service';
import { byName, type Named } from '../hr-setup-list/setup-facts';
import type { SetupLineDto } from '../hr-setup-list/setup-list.dto';
import { SetupListService } from '../hr-setup-list/setup-list.service';
import { monthOfRun } from '../payroll/month/month-now';
import { loadOpenDebts } from '../payroll/owed/open-debts';
import { formatDay } from '../payroll/pay-lines';
import { monthText } from '../payroll/pay-months';
import { PayrollService } from '../payroll/payroll.service';
import { paidWithoutPayslip } from '../payroll/payslips/payslip-versions';
import { loadLastPays } from '../payroll/run/last-pays.loader';
import { StaffLoginsService, type StaffLoginState } from '../staff-logins/staff-logins.service';
import { listOf, LONGEST, peopleCounts, soonAfter, worksOn } from './home-facts';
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
    const now = new Date();
    const timeZone = await companyTimeZone(this.prisma, companyId);
    const today = businessDate(now, timeZone);
    const everybody = await this.everybody(companyId);
    const shown = everybody.filter((person) => !isPayHiddenFrom(user, person));
    const isOn = may(user, 'payroll:read') && (await this.flags.isEnabled(companyId, 'hr-payroll'));
    const lastPays = isOn ? await this.lastPays(companyId, shown, today, timeZone) : null;
    // Before the new payroll nobody owes anything here, and no payslip of it is there.
    const [openDebts, payslipsLeft] = lastPays ? await Promise.all([this.openDebts(user, office, companyId, today), this.payslipsLeft(user, companyId)]) : [null, null];
    if (!may(user, 'employee:write') || !office.mayChangePeople) {
      // Refused here and not by the permission of the route, so that the website can tell this refusal from others and open another page.
      if (!lastPays) throw hrRefusal('PEOPLE_READ_ONLY', 'Home is for the people who may change staff records.');
      // Whoever only reads pay has nothing here but what is still open about pay.
      const nothing = { owner: null, attendance: false, setup: null, people: null, phoneApp: null, documents: null, notice: null, notReady: null };
      return { date: formatDay(today), at: now.toISOString(), ...nothing, lastPays, openDebts, payslipsLeft };
    }
    const working = worksOn(shown, today);
    const ids = working.map(({ id }) => id);
    const lines = await this.setupList.list(user);
    const attendance = await this.flags.isEnabled(companyId, 'hr-attendance');
    const [phoneApp, documents, notice, notReady, owner] = await Promise.all([
      this.phoneApp(companyId, ids, attendance),
      may(user, 'employee:private') ? this.documents(companyId, working, today) : null,
      this.notice(user, companyId, new Map(shown.map((person) => [person.id, person])), today, attendance),
      may(user, 'payroll:read') && may(user, 'employee:private') ? this.notReady(user, companyId, ids, today) : null,
      office.isOwner && may(user, 'payroll:read') && may(user, 'employee:private') ? this.ownerHome.blocks(user, { companyId, now, timeZone, everybody }) : null,
    ]);
    return {
      date: formatDay(today), at: now.toISOString(),
      owner: owner && { ...owner, leaverLogins: openLogins(lines) },
      attendance, setup: missing(lines), people: peopleCounts(working, today), phoneApp, documents, notice, notReady, lastPays, openDebts, payslipsLeft,
    };
  }

  private async lastPays(companyId: string, people: Awaited<ReturnType<HomeService['everybody']>>, today: Date, timeZone: string): Promise<HomeDto['lastPays']> {
    const open = await loadLastPays(this.prisma, companyId, people, today, timeZone);
    return open && open.map(({ lastDay, due, ...one }) => ({ ...one, lastDay: formatDay(lastDay), due: formatDay(due) }));
  }

  private async openDebts(user: RequestUser, rules: HrRules, companyId: string, today: Date): Promise<HomeDto['openDebts']> {
    const debts = await loadOpenDebts(this.prisma, user, rules, companyId, today);
    return { count: debts.length, debts: debts.slice(0, LONGEST) };
  }

  private async payslipsLeft(user: RequestUser, companyId: string): Promise<HomeDto['payslipsLeft']> {
    const runs = await paidWithoutPayslip(this.prisma, user, companyId);
    return runs.map(({ run: { id, type, ownerOnly, ...period }, people }) => ({ id, type, ownerOnly, month: monthText(monthOfRun(period).start), left: listOf(people) }));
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
      select: { id: true, name: true, status: true, isActive: true, joiningDate: true, exitDate: true, dateOfBirth: true, phone: true, payHiddenAt: true, createdAt: true },
    });
  }

  /** `attendance`: the phones that wait stand in the list of Approvals, and nothing is counted twice. */
  private async phoneApp(companyId: string, ids: string[], attendance: boolean): Promise<HomeDto['phoneApp']> {
    if (!(await this.flags.isEnabled(companyId, 'hr-app-logins'))) return null;
    const [states, phones] = await Promise.all([
      this.logins.statesOf(companyId, ids),
      attendance ? null : this.prisma.staffPhone.findMany({ where: { companyId, employeeId: { in: ids }, state: StaffPhoneState.WAITING, forgottenAt: null }, select: { employeeId: true } }),
    ]);
    const isIn = (id: string, ...wanted: StaffLoginState[]) => wanted.includes(states.get(id) ?? 'NOT_INVITED');
    const count = (...wanted: StaffLoginState[]) => ids.filter((id) => isIn(id, ...wanted)).length;
    return {
      joined: count(...HAS_LOGIN), invited: count('INVITED'), expired: count('EXPIRED'), notInvited: count('NOT_INVITED'), blocked: count('BLOCKED'),
      phonesWaiting: phones && phones.filter(({ employeeId }) => isIn(employeeId, ...HAS_LOGIN, 'BLOCKED')).length,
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

  /** `attendance`: as for the phones, those who do not agree stand in the list of Approvals. */
  private async notice(user: RequestUser, companyId: string, shown: ReadonlyMap<string, { dateOfBirth: Date | null }>, today: Date, attendance: boolean): Promise<HomeDto['notice']> {
    if (!(await this.flags.isEnabled(companyId, 'hr-notice'))) return null;
    const open = await this.noticePeople.stillOpen(user);
    if (!open.notice) return null;
    const those = (people: Named[]) => people.filter(({ id }) => shown.has(id));
    const told = { unread: those(open.unread).length, accountAfterNo: listOf(those(open.accountAfterNo)) };
    if (attendance) return { ...told, notAgreed: null };
    const notAgreed = those(open.notAgreed);
    const lines = await this.prisma.hrPersonCheckInRule.findMany({ where: { companyId, employeeId: { in: notAgreed.map(({ id }) => id) } }, select: { employeeId: true, validFrom: true, way: true, outside: true } });
    const linesOf = (id: string) => lines.filter(({ employeeId }) => employeeId === id).map((line) => ({ ...line, shopIds: [] }));
    return { ...told, notAgreed: listOf(notAgreed.filter(({ id }) => waitsForAnotherWay(linesOf(id), shown.get(id)!.dateOfBirth, today))) };
  }

  private async notReady(user: RequestUser, companyId: string, ids: string[], today: Date): Promise<HomeDto['notReady']> {
    const [withoutAccount, withoutPay] = await Promise.all([
      this.prisma.employee.findMany({
        where: {
          companyId, id: { in: ids }, secrets: { none: { kind: EmployeeSecretKind.BANK_ACCOUNT } },
          AND: [
            { OR: [{ bankAccountNumber: null }, { bankAccountNumber: '' }] }, { OR: [{ upiId: null }, { upiId: '' }] },
            // Whoever is not paid through payroll needs no account.
            { OR: [{ statutory: { is: null } }, { statutory: { notPaidFrom: null } }, { statutory: { notPaidFrom: { gt: today } } }] },
          ],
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
