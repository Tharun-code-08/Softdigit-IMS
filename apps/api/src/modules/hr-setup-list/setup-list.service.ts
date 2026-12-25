import { Injectable } from '@nestjs/common';
import { MembershipStatus, RoleName } from '@prisma/client';
import { isPayHiddenFrom } from '../../common/auth/hidden-pay';
import { HrOffice } from '../../common/auth/hr-office.service';
import { holdsPermission } from '../../common/auth/permission-catalog';
import { TenantContext } from '../../common/tenant/tenant-context';
import type { RequestUser } from '../../common/types/request-user';
import { requireCompanyId } from '../../common/utils/shop-scope';
import { companyToday } from '../../common/utils/tenant-today';
import { FeatureFlagsService } from '../../common/workflow-engine/ops/feature-flags.service';
import { PrismaService } from '../../prisma/prisma.service';
import { hasLeft } from '../employees/leaving';
import { savedWholeAadhaar } from '../employees/whole-aadhaar';
import { NoticePeopleService } from '../hr-notice/notice-people.service';
import { peopleWithoutOpening } from '../hr-leave/leave.loader';
import { ruleOn } from '../hr-settings/company-rules';
import { loadCompanyRules } from '../hr-settings/company-rules.loader';
import { possibleContacts } from '../hr-settings/hr-contact';
import { NO_LONGER_HERE } from '../hr-settings/rule-values';
import { HrHolidaysService } from '../hr-setup/hr-holidays.service';
import { HrShopsService } from '../hr-setup/hr-shops.service';
import { numberProblem, numbersUsedTwice } from '../staff-logins/phone-numbers';
import { StaffLoginsService } from '../staff-logins/staff-logins.service';
import { byName, needsTamil, peopleFacts, type Named, type PeopleFacts } from './setup-facts';
import { attendanceLines, leaveLines, peopleLines, type Attendance, type Contact, type Notice, type Numbers, type WholeAadhaar } from './setup-lines';
import type { SetupLineDto } from './setup-list.dto';

const DECEMBER = 11;
const NOT_JOINED = new Set(['NOT_INVITED', 'INVITED', 'EXPIRED']);

/**
 * What HR has entered and what is still missing. Worked out each time somebody asks: nothing is ticked by hand, and nothing
 * is stored. Each line asks the part it is about, so the list and that page never say two things.
 */
@Injectable()
export class SetupListService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly flags: FeatureFlagsService,
    private readonly hrOffice: HrOffice,
    private readonly logins: StaffLoginsService,
    private readonly noticePeople: NoticePeopleService,
    private readonly shops: HrShopsService,
    private readonly holidays: HrHolidaysService,
  ) {}

  async list(user: RequestUser): Promise<SetupLineDto[]> {
    const companyId = requireCompanyId(user);
    (await this.hrOffice.rulesFor(user)).assertMayChangePeople();
    const today = await companyToday(this.prisma, companyId);
    const everybody = await this.everybody(companyId);
    const facts = peopleFacts(everybody, today);
    const isOn = (feature: 'hr-app-logins' | 'hr-notice' | 'hr-attendance' | 'hr-leave') => this.flags.isEnabled(companyId, feature);
    const people = peopleLines({
      facts,
      numbers: numbersOf(everybody, facts),
      managersNotJoined: (await isOn('hr-app-logins')) ? await this.notJoined(companyId, facts.managers) : null,
      contact: await this.contact(companyId, today),
      notice: (await isOn('hr-notice')) ? await this.notice(user, today) : null,
      wholeAadhaar: await this.wholeAadhaar(user, everybody),
      leaversWithLogin: await this.leaversWithLogin(companyId, everybody, today),
    });
    return [
      ...people,
      ...((await isOn('hr-attendance')) ? attendanceLines(await this.attendance(user, companyId, today, facts)) : []),
      ...((await isOn('hr-leave')) ? leaveLines(await this.withoutOpening(companyId)) : []),
    ];
  }

  private async withoutOpening(companyId: string): Promise<Named[] | null> {
    const people = await peopleWithoutOpening(this.prisma, companyId);
    return people && named(people);
  }

  private everybody(companyId: string) {
    return this.prisma.employee.findMany({
      where: { companyId },
      select: {
        id: true, name: true, status: true, isActive: true, joiningDate: true, exitDate: true, dateOfBirth: true, gender: true, designation: true,
        fatherOrHusbandName: true, phone: true, shopId: true, reportsToId: true, userId: true, payHiddenAt: true,
        jobLines: { select: { validFrom: true, legalGroup: true } },
        usualShifts: { select: { id: true }, take: 1 },
        staffLogin: { select: { userId: true } },
      },
    });
  }

  private async notJoined(companyId: string, managers: Named[]): Promise<Named[]> {
    const states = await this.logins.statesOf(companyId, managers.map(({ id }) => id));
    return managers.filter(({ id }) => NOT_JOINED.has(states.get(id) ?? 'NOT_INVITED'));
  }

  private async contact(companyId: string, today: Date): Promise<Contact> {
    const [rules, possible] = await Promise.all([loadCompanyRules(this.prisma, companyId), possibleContacts(this.prisma, companyId)]);
    const named = ruleOn(rules, 'HR_CONTACT', today);
    if (named === null) return { name: null, former: null };
    const contact = possible.find(({ userId }) => userId === named);
    if (contact) return { name: contact.name, former: null };
    // Their login here can have ended. The id comes from this company's own setting.
    const former = await TenantContext.runWithSystemAccess(() => this.prisma.user.findUnique({ where: { id: named }, select: { name: true } }));
    return { name: null, former: former?.name ?? NO_LONGER_HERE };
  }

  private async notice(user: RequestUser, today: Date): Promise<Notice> {
    const { notice, unread, withoutYes } = await this.noticePeople.stillOpen(user);
    return { isInForce: notice !== null, needsTamil: needsTamil(notice, today), unread, withoutYes };
  }

  /** Whoever may not see the numbers of a person cannot shorten them either, so nobody is named to them. */
  private async wholeAadhaar(user: RequestUser, everybody: Everybody): Promise<WholeAadhaar | null> {
    if (!holdsPermission(user.permissions ?? [], 'employee:private')) return null;
    const saved = await savedWholeAadhaar(this.prisma, requireCompanyId(user));
    const shown = everybody.filter((person) => !isPayHiddenFrom(user, person));
    return saved && { people: named(shown.filter(({ id }) => saved.has(id))), ofEverybody: shown.length === everybody.length };
  }

  /** People who have left and whose paid login still opens. The only Owner's own is nothing to close. */
  private async leaversWithLogin(companyId: string, everybody: Everybody, today: Date): Promise<Named[]> {
    const leavers = new Map(everybody.filter((person) => hasLeft(person) && !(person.exitDate && person.exitDate >= today)).map((person) => [person.id, person]));
    const loginsOf = ({ userId, staffLogin }: Everybody[number]) => [userId, staffLogin?.userId].filter((id) => !!id) as string[];
    const ofLeavers = { role: { name: { not: RoleName.STAFF } }, OR: [{ userId: { in: [...leavers.values()].flatMap(loginsOf) } }, { ownEmployeeId: { in: [...leavers.keys()] } }] };
    const open = await this.prisma.companyMembership.findMany({
      where: { companyId, status: MembershipStatus.ACTIVE, user: { isActive: true }, OR: [{ role: { name: RoleName.OWNER } }, ofLeavers] },
      select: { userId: true, ownEmployeeId: true, role: { select: { name: true } } },
    });
    const owners = open.filter(({ role }) => role.name === RoleName.OWNER).length;
    const records = open.filter(({ role }) => role.name !== RoleName.OWNER || owners > 1).map(({ userId, ownEmployeeId }) => everybody.filter((person) => person.id === ownEmployeeId || loginsOf(person).includes(userId)));
    // Somebody who came back has a second record with the same login.
    const left = records.filter((ofLogin) => ofLogin.every(({ id }) => leavers.has(id))).flat();
    return named([...new Set(left)]);
  }

  private async attendance(user: RequestUser, companyId: string, today: Date, facts: PeopleFacts): Promise<Attendance> {
    const year = today.getUTCFullYear();
    const [shops, shifts, thisYear, nextYear] = await Promise.all([
      this.shops.list(user),
      this.prisma.shift.count({ where: { companyId, archived: false } }),
      this.holidays.year(user, year),
      today.getUTCMonth() === DECEMBER ? this.holidays.year(user, year + 1) : null,
    ]);
    const { allowed } = thisYear;
    const short = (of: typeof thisYear) => named(of.shops.filter(({ national, festival }) => national < allowed.national || festival < allowed.festival));
    const without = shops.filter(({ attendanceFrom }) => !attendanceFrom);
    return {
      withoutLocation: named(shops.filter(({ id, latitude }) => latitude === null && facts.shopsWithStaff.has(id))),
      shifts,
      withoutUsualShift: facts.withoutUsualShift,
      holidays: { allowed, year, short: short(thisYear), nextShort: nextYear ? short(nextYear) : [] },
      firstDay: { hasAny: without.length < shops.length, without: named(without) },
    };
  }
}

type Everybody = Awaited<ReturnType<SetupListService['everybody']>>;

const named = (rows: readonly Named[]): Named[] => rows.map(({ id, name }) => ({ id, name })).sort(byName);

/** By the rules of the logins for the phone app. */
function numbersOf(everybody: Everybody, { working }: PeopleFacts): Numbers {
  const works = new Set(working.map(({ id }) => id));
  const people = everybody.filter(({ id }) => works.has(id));
  // Also with a number of somebody who is still marked as working after their last day, as when they are invited.
  const twice = numbersUsedTwice(everybody.filter((person) => !hasLeft(person)).map(({ phone }) => phone));
  const having = (problem: ReturnType<typeof numberProblem>) => named(people.filter(({ phone }) => numberProblem(phone, twice) === problem));
  return { wrong: having('NUMBER_WRONG'), twice: having('NUMBER_USED_TWICE'), missing: having('NUMBER_MISSING') };
}
