import { ConflictException, Injectable } from '@nestjs/common';
import { type HrPayroll, type Prisma, RoleName } from '@prisma/client';
import { isPayHiddenFrom } from '../../../common/auth/hidden-pay';
import { hrRefusal, isOwnerOrHr } from '../../../common/auth/hr-office.service';
import type { RequestUser } from '../../../common/types/request-user';
import { requireCompanyId } from '../../../common/utils/shop-scope';
import { companyToday } from '../../../common/utils/tenant-today';
import { PrismaService } from '../../../prisma/prisma.service';
import { AuditService } from '../../audit/audit.service';
import { bringCompanyAccounts } from '../../employees/account-store';
import { changedFields } from '../../employees/hr-history';
import { who } from '../../hr-setup-list/setup-lines';
import { refused } from '../../hr-setup/refusals';
import { finishedMonths } from '../finished-months';
import { takeOutInputs } from '../month/pay-inputs.service';
import { PayrollBooks } from '../books/payroll-books.service';
import { monthOf, payMonth } from '../month-pay';
import { formatDay, parseDay } from '../pay-lines';
import { checkedPayMonth, firstOpenMonth, monthInWords, monthText, setupMonth } from '../pay-months';
import { leftOf, OWED_ROW } from '../owed/advances.view';
import { PayrollService } from '../payroll.service';
import { loadWithoutTotals } from '../opening/totals.loader';
import { loadUndecided } from '../statutory/cover-facts';
import { changeSetup, type SetupWork } from './change-setup';
import { bringBack, endOldDeductions, linesToBringBack } from './old-deductions';
import type { PaySetupDto, SavePaySetupDto, StartPayrollDto } from './pay-setup.dto';
import { loadSetupFacts, loadStartFacts, runsFrom, tellsEverybody } from './setup.loader';
import { PERCENTAGES } from './percent-parts';
import { distinct, missingFor, registrationWarnings, startProblems, type StartCode } from './start-check';

type Registration = Pick<HrPayroll, 'pfRegistered' | 'pfCode' | 'pfSince' | 'esiRegistered' | 'esiCode' | 'esiSince'>;
const REGISTRATION = ['pfRegistered', 'pfCode', 'pfSince', 'esiRegistered', 'esiCode', 'esiSince'] as const satisfies (keyof Registration)[];
const BOTH = [
  { name: 'PF', registered: 'pfRegistered', code: 'pfCode', since: 'pfSince' },
  { name: 'ESI', registered: 'esiRegistered', code: 'esiCode', since: 'esiSince' },
] as const;

/** What a company enters before the new payroll can work, its start, and the way back. */
@Injectable()
export class PaySetupService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly payroll: PayrollService,
    private readonly books: PayrollBooks,
  ) {}

  /** `month`: what is missing for that one. After the start it is always about the months that the new payroll makes. */
  async get(user: RequestUser, month?: string): Promise<PaySetupDto> {
    const companyId = requireCompanyId(user);
    const today = await companyToday(this.prisma, companyId);
    const asked = month === undefined ? null : checkedPayMonth('month', month, today);
    const facts = await loadSetupFacts(this.prisma, companyId, today);
    const { payroll } = facts;
    const firstMonth = payroll?.firstMonth ?? null;
    // Nobody is asked again about a month whose run is finished.
    const firstOpen = firstMonth && firstOpenMonth(firstMonth, await finishedMonths(this.prisma, companyId));
    const about = asked && !firstMonth ? asked : setupMonth(firstOpen, today);
    const forReader = <P extends { payHiddenAt: Date | null }>(people: P[]) => (isOwnerOrHr(user) ? people.filter((person) => !isPayHiddenFrom(user, person)) : []);
    const undecided = forReader(await loadUndecided(this.prisma, companyId, about));
    // A later month than the first one has payslips of the new payroll before it, so nobody needs totals for it.
    const withoutTotals = firstMonth && about > firstMonth ? [] : forReader(await loadWithoutTotals(this.prisma, companyId, about));
    return {
      version: payroll?.version ?? 0,
      firstMonth: firstMonth && monthText(firstMonth),
      month: monthText(about),
      defaultShopId: payroll?.defaultShopId ?? null,
      pfRegistered: payroll?.pfRegistered ?? null,
      pfCode: payroll?.pfCode ?? null,
      pfSince: payroll?.pfSince ? formatDay(payroll.pfSince) : null,
      esiRegistered: payroll?.esiRegistered ?? null,
      esiCode: payroll?.esiCode ?? null,
      esiSince: payroll?.esiSince ? formatDay(payroll.esiSince) : null,
      endedPeople: await this.endedPeople(user, payroll),
      missing: missingFor({ ...facts, undecided, withoutTotals, withoutAccount: await this.withoutAccount(this.prisma, companyId, payroll, about) }, about),
      tellsCovers: await tellsEverybody(this.prisma, user, companyId),
      warnings: registrationWarnings(facts, today),
    };
  }

  async save(user: RequestUser, dto: SavePaySetupDto): Promise<PaySetupDto> {
    const { defaultShopId } = dto;
    return this.change(user, dto.version, async (tx, { companyId, payroll, today }) => {
      assertRegistration(dto, payroll, today);
      const before = payroll?.defaultShopId ?? null;
      const shops = await tx.shop.findMany({ where: { companyId, id: { in: [before, defaultShopId].flatMap((id) => id ?? []) } }, select: { id: true, shopName: true, isActive: true } });
      const shopOf = (id: string | null) => shops.find((shop) => shop.id === id);
      const isOtherShop = defaultShopId !== before;
      if (isOtherShop && payroll?.firstMonth && !defaultShopId) {
        throw new ConflictException({ message: 'The new payroll needs a default shop. Choose another one.', code: 'DEFAULT_SHOP_NEEDED', details: { field: 'defaultShopId' } });
      }
      // One that was switched off since stops nothing else from being saved.
      if (isOtherShop && defaultShopId && !shopOf(defaultShopId)?.isActive) throw refused('defaultShopId', 'Choose a shop that is in use.');

      const registration = registrationOf(dto);
      const changes = [
        ...changedFields<Registration>(payroll ?? {}, registration, REGISTRATION),
        // By id, because two shops can have one name.
        ...(isOtherShop ? [{ field: 'defaultShop', from: shopOf(before)?.shopName, to: shopOf(defaultShopId)?.shopName }] : []),
      ];
      return changes.length ? { action: 'PAY_SETUP_CHANGED', changes, row: { ...registration, defaultShopId } } : null;
    });
  }

  /** Everything that is open stops it, but for the old deductions and the drafts once the Owner agrees that they go. */
  async start(user: RequestUser, dto: StartPayrollDto): Promise<PaySetupDto> {
    assertOwner(user);
    // An older server may have changed only the records. From the start on the lines have to say the same.
    await bringCompanyAccounts(this.prisma, requireCompanyId(user), new Date());
    return this.change(user, dto.version, async (tx, { companyId, payroll, today }) => {
      if (payroll?.firstMonth) {
        throw new ConflictException({ message: `The new payroll starts in ${monthInWords(payroll.firstMonth)} already. Take the start back first to choose another month.`, code: 'ALREADY_STARTED' });
      }
      const firstMonth = checkedPayMonth('firstMonth', dto.firstMonth, today);
      const agreed = (code: StartCode) => (code === 'OLD_DEDUCTIONS' && dto.endOldDeductions) || (code === 'DRAFT_EXISTS' && dto.deleteDrafts);
      const open = startProblems({ ...(await loadStartFacts(tx, companyId, today, firstMonth)), withoutAccount: await this.withoutAccount(tx, companyId, payroll, firstMonth) }, firstMonth).filter(({ code }) => !agreed(code));
      if (open.length) throw new ConflictException({ message: `The new payroll cannot start in ${monthInWords(firstMonth)} yet.`, code: 'NOT_READY', details: { open } });

      // The accountant needs them for the opening balance, before the first entry.
      await this.books.makeAccounts(tx, companyId, user.id);
      await this.payroll.deleteDrafts(tx, user, runsFrom(firstMonth));
      const endedLines = await endOldDeductions(tx, user, firstMonth);
      return { action: 'PAYROLL_STARTED', changes: [{ field: 'firstMonth', to: monthText(firstMonth) }], row: { firstMonth, endedLines } };
    });
  }

  /** The older payroll makes the runs again. `withDeductions`: with the old deductions as they were before the start. */
  async takeBackStart(user: RequestUser, withDeductions: boolean, version: number): Promise<PaySetupDto> {
    assertOwner(user);
    return this.change(user, version, async (tx, { companyId, payroll }) => {
      if (!payroll?.firstMonth) throw new ConflictException({ message: 'The new payroll has not been started.', code: 'NOT_STARTED' });
      const { firstMonth } = payroll;
      const run = await tx.payrollRun.findFirst({ where: { companyId, method: 'FULL', status: { not: 'DRAFT' } }, orderBy: [{ periodYear: 'asc' }, { periodMonth: 'asc' }, { ownerOnly: 'asc' }] });
      if (run) {
        const month = monthInWords(payMonth(run.periodYear, run.periodMonth).start);
        throw new ConflictException({ message: `${run.ownerOnly ? 'Your own run' : 'The run'} for ${month} is no longer a draft, so the start stays. Send it back to draft first.`, code: 'RUN_NOT_DRAFT' });
      }
      const percentages = await tx.employeeSalaryStructureLine.findMany({ where: { companyId, ...PERCENTAGES }, select: { employee: { select: { id: true, name: true } } } });
      if (percentages.length) {
        const people = distinct(percentages.map(({ employee }) => employee));
        throw new ConflictException({
          message: `${who(people, 'has', 'have')} a percentage in their pay, and the payroll of before would pay it in rupees. Take these lines out first.`, code: 'PERCENT_LINES', details: { people },
        });
      }
      await assertNoOpenAdvance(tx, companyId);
      await this.payroll.deleteDrafts(tx, user, { method: 'FULL' });
      await takeOutInputs(tx, user, companyId, firstMonth);
      if (withDeductions) await bringBack(tx, user, payroll, firstMonth);
      return { action: 'PAYROLL_START_TAKEN_BACK', changes: [{ field: 'firstMonth', from: monthText(firstMonth) }], row: { firstMonth: null, endedLines: [] } };
    });
  }

  /** Without the rows of PF or ESI for a company that is not registered. */
  private withoutAccount(db: Prisma.TransactionClient, companyId: string, payroll: HrPayroll | null, month: Date): Promise<string[]> {
    const lastDay = monthOf(month).end;
    // Interest is paid seldom, and is refused then with a sentence that names the row.
    return this.books.withoutAccount(db, companyId, lastDay, ['DUES_CHARGES', ...(payroll?.pfRegistered ? [] : ['EMPLOYER_PF', 'PF'] as const), ...(payroll?.esiRegistered ? [] : ['EMPLOYER_ESI', 'ESI'] as const)]);
  }

  /** For the Owner alone. Whoever has left by the first month is not counted, because nothing is taken from them. */
  private async endedPeople({ role }: RequestUser, payroll: HrPayroll | null): Promise<number | null> {
    if (role !== RoleName.OWNER || !payroll?.firstMonth) return null;
    const { firstMonth } = payroll;
    const { back } = await linesToBringBack(this.prisma, payroll, firstMonth);
    const stay = back.filter(({ employee: { exitDate } }) => !exitDate || exitDate >= firstMonth);
    return new Set(stay.map(({ employeeId }) => employeeId)).size;
  }

  private async change(user: RequestUser, version: number, work: SetupWork): Promise<PaySetupDto> {
    await changeSetup({ prisma: this.prisma, audit: this.audit }, user, version, work);
    return this.get(user);
  }
}

/** The payroll of before takes no advance that was entered here, and the next start would take what it took by a typed deduction once more. */
async function assertNoOpenAdvance(tx: Prisma.TransactionClient, companyId: string): Promise<void> {
  const advances = await tx.hrOwed.findMany({ where: { companyId, kind: 'ADVANCE' }, include: OWED_ROW });
  const people = distinct(advances.filter((row) => leftOf(row).gt(0)).map(({ employee: { id, name } }) => ({ id, name })));
  if (!people.length) return;
  throw new ConflictException({
    message: `${who(people, 'has', 'have')} an open advance here, and the payroll of before does not know it. Record what was paid back, or close it first.`, code: 'ADVANCES_OPEN', details: { people },
  });
}

/** By the role alone: who starts it is the same with the switch of the HR role on or off. */
function assertOwner({ role }: RequestUser) {
  if (role !== RoleName.OWNER) throw hrRefusal('OWNER_ONLY', 'Only the Owner starts the new payroll and takes the start back.');
}

/** A registration has a code and a first day. After the start it can be corrected and does not go, and nothing is left open. */
function assertRegistration(dto: SavePaySetupDto, payroll: HrPayroll | null, today: Date) {
  for (const { name, registered, code, since } of BOTH) {
    const [day, isRegistered] = [dto[since], dto[registered]];
    if (payroll?.firstMonth && payroll[registered] && !isRegistered) {
      throw new ConflictException({ message: `The company stays registered for ${name}, also with fewer people.`, code: 'STAYS_REGISTERED', details: { field: registered } });
    }
    if (payroll?.firstMonth && isRegistered === null) throw refused(registered, `Say whether the company is registered for ${name}.`);
    if (!isRegistered) continue;
    if (!dto[code]) throw refused(code, `Enter the ${name} code of the company.`);
    if (!day) throw refused(since, `Enter since when the company is registered for ${name}.`);
    if (parseDay(day) > today) throw refused(since, 'Choose today or an earlier day.');
  }
}

/** What is stored: the code and the day only with a registration. */
function registrationOf({ pfRegistered, pfCode, pfSince, esiRegistered, esiCode, esiSince }: SavePaySetupDto): Registration {
  return {
    pfRegistered, pfCode: pfRegistered ? pfCode : null, pfSince: pfRegistered && pfSince ? parseDay(pfSince) : null,
    esiRegistered, esiCode: esiRegistered ? esiCode : null, esiSince: esiRegistered && esiSince ? parseDay(esiSince) : null,
  };
}
