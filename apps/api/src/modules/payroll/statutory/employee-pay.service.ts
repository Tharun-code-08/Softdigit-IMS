import { Injectable } from '@nestjs/common';
import type { HrPersonStatutory } from '@prisma/client';
import { holdsPermission } from '../../../common/auth/permission-catalog';
import { HrOffice, isOwnerOrHr } from '../../../common/auth/hr-office.service';
import type { RequestUser } from '../../../common/types/request-user';
import { requireCompanyId } from '../../../common/utils/shop-scope';
import { companyToday } from '../../../common/utils/tenant-today';
import { PrismaService } from '../../../prisma/prisma.service';
import { AuditService } from '../../audit/audit.service';
import { changedFields } from '../../employees/hr-history';
import { refused } from '../../hr-setup/refusals';
import { waitsForOwner } from '../changes/pay-changes';
import { changesOf } from '../changes/pay-changes.view';
import { payMonth } from '../month-pay';
import { amountsOn, pricedLines } from '../pay-amounts';
import { formatDay, parseDay } from '../pay-lines';
import { monthsLater, monthStart, monthText } from '../pay-months';
import { PayrollService } from '../payroll.service';
import { seesOwnersRuns } from '../run/whose-month';
import { changePerson, decideEsi, decidePf, decideTax, logDecided, mayDecide, personMonth, type PersonWork } from './change-person';
import { loadCoverFacts, monthAsked, openFor, ownRunsTook, taxCompanyOf, taxPersonOf } from './cover-facts';
import { coverSpan, later, openCovers } from './covers';
import type { EmployeePayDto, EmployeeTaxDto, SetEsiDto, SetFactsDto, SetMaternityDto, SetPfDto, SetTaxDto } from './employee-pay.dto';
import { decisions, fullMonth, money, shownOpen } from './pay-view';
import { loadTaxFacts } from './tax-facts';
import { decidableHalfYears, type RunOfMonth, shownHalfYear } from './tax-view';

const NO_FACTS = { disabilityFrom: null, notPaidFrom: null, notPaidReason: null, ptFreeReason: null };
const factsOf = (row: HrPersonStatutory | null) => (row ? {
  disabilityFrom: row.disabilityFrom && formatDay(row.disabilityFrom), notPaidFrom: row.notPaidFrom && monthText(row.notPaidFrom), notPaidReason: row.notPaidReason, ptFreeReason: row.ptFreeReason,
} : NO_FACTS);

/** What a person is paid, what of it counts for PF and ESI, and whether they are in them. */
@Injectable()
export class EmployeePayService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly hrOffice: HrOffice,
    private readonly payroll: PayrollService,
  ) {}

  /** `month`: the one from which on HR is asked, while there is no start. */
  async of(user: RequestUser, employeeId: string, month?: string): Promise<EmployeePayDto> {
    const companyId = requireCompanyId(user);
    const rules = await this.hrOffice.rulesFor(user);
    const lines = await this.payroll.getEmployeeStructure(user, employeeId);
    const today = await companyToday(this.prisma, companyId);
    const { company, people: [person] } = await loadCoverFacts(this.prisma, companyId, [employeeId]);
    const span = coverSpan(monthAsked(openFor(user, person), month, today), today);
    const now = later(span.from, monthsLater(today, 0));
    const seesAll = isOwnerOrHr(user);
    const open = seesAll ? openCovers(person, company, span.from, span.to) : { pf: null, esi: null };

    const taxes = seesAll ? await loadTaxFacts(this.prisma, companyId, monthsLater(today, -1), { employeeIds: [employeeId] }) : null;
    const taxed = taxes && { person: taxPersonOf(person, taxes), company: taxCompanyOf(company, taxes, span.from), taxes };

    const writers = [...person.entries.map(({ createdById }) => createdById), ...[...person.pf, ...person.esi, ...(taxed?.person.choices ?? [])].map(({ enteredById }) => enteredById)];
    const users = await this.prisma.user.findMany({ where: { id: { in: writers.filter((id) => id !== null) } }, select: { id: true, name: true } });
    const nameOf = (id: string) => users.find((one) => one.id === id)?.name ?? 'A former user';
    const entered = ({ reason, enteredById, enteredAt }: { reason: string | null; enteredById: string; enteredAt: Date }) =>
      ({ reason: seesAll ? reason : null, by: nameOf(enteredById), at: enteredAt.toISOString() });

    const isOwner = seesOwnersRuns(user);
    const ownRuns = taxed && isOwner ? await this.ownRuns(companyId) : null;
    // That of HR has the month in its address, and one of the Owner's its id.
    const runOf: RunOfMonth = (one) => (person.isOwnersMonth(one) ? (ownRuns?.get(one.getTime()) ?? null) : monthText(one));
    /** Who is free says a lot about somebody, and so does an amount of 0, so others hear nothing at all. */
    const tax: EmployeeTaxDto | null = taxed && { free: taxed.person.isFree, halfYears: decidableHalfYears(taxed.person, taxed.company, span, today, isOwner).map((one) => shownHalfYear(taxed.person, taxed.company, one, today, { isOwner, nameOf, runOf, ownTook: (halfYear) => ownRunsTook(person, taxed.taxes, halfYear) })) };
    const priced = pricedLines(person.entries);
    return {
      version: seesAll ? (person.statutory?.version ?? 0) : 0,
      canChange: mayDecide(user, rules, person),
      payType: person.payType,
      firstMonth: company.firstMonth && monthText(company.firstMonth),
      lines: lines.map(({ component: { percentOf, ...component }, ...line }) => {
        const isPercent = line.unit === 'PERCENT';
        const paid = isPercent && line.state !== 'ENDED' ? amountsOn(priced, company.parts, later(line.effectiveFrom, today)).find(({ part }) => part.id === component.id) : undefined;
        const createdById = person.entries.find(({ id }) => id === line.id)?.createdById;
        return {
          ...line, component, amount: line.amount.toString(), payType: paid?.payType ?? line.payType,
          percentOf: isPercent ? (percentOf?.name ?? null) : null, inRupees: paid ? money(paid.amount) : null, by: createdById ? nameOf(createdById) : null,
        };
      }),
      ...fullMonth(person, company, today),
      pf: company.pfSince && {
        covers: decisions(person.pf, now).map((one) => ({ month: monthText(one.month), state: one.state, cover: one.cover, employeeOn: one.employeeOn, employerOn: one.employerOn, ...entered(one) })),
        open: shownOpen(open.pf),
      },
      // Only the Owner and HR are told about ESI.
      tellsEsi: seesAll,
      esi: seesAll && company.esiSince ? {
        covers: decisions(person.esi, now).map((one) => ({ month: monthText(one.month), state: one.state, cover: one.cover, until: one.until && formatDay(one.until), ...entered(one) })),
        open: shownOpen(open.esi),
      } : null,
      tax,
      facts: seesAll ? factsOf(person.statutory) : null,
      waits: (await waitsForOwner(this.prisma, this.hrOffice, user)) === 'WAITS',
      // Who only reads pay is told what counts, and no amount that was only asked for or refused.
      changes: holdsPermission(user.permissions ?? [], 'payroll:manage') ? await changesOf(this.prisma, companyId, employeeId, ['PAY_SET', 'PAY_END']) : [],
    };
  }

  /** The Owner's own runs by their month, drafts too. */
  private async ownRuns(companyId: string): Promise<ReadonlyMap<number, string>> {
    const runs = await this.prisma.payrollRun.findMany({ where: { companyId, type: 'MONTHLY', ownerOnly: true }, select: { id: true, periodYear: true, periodMonth: true } });
    return new Map(runs.map(({ id, periodYear, periodMonth }) => [payMonth(periodYear, periodMonth).start.getTime(), id]));
  }

  setPf(user: RequestUser, employeeId: string, { version, ...sent }: SetPfDto): Promise<EmployeePayDto> {
    return this.change(user, employeeId, version, async (tx, now) => ({ lines: [await decidePf(tx, user, now, sent)] }));
  }

  setEsi(user: RequestUser, employeeId: string, { version, ...sent }: SetEsiDto): Promise<EmployeePayDto> {
    return this.change(user, employeeId, version, async (tx, now) => ({ lines: [await decideEsi(tx, user, now, sent)] }));
  }

  setTax(user: RequestUser, employeeId: string, { version, ...sent }: SetTaxDto): Promise<EmployeePayDto> {
    return this.change(user, employeeId, version, async (tx, now) => {
      const line = await decideTax(tx, user, now, sent);
      return line && { lines: [line] };
    }, sent.month);
  }

  setFacts(user: RequestUser, employeeId: string, { version, disabilityFrom, notPaidFrom, notPaidReason, ptFreeReason }: SetFactsDto): Promise<EmployeePayDto> {
    return this.change(user, employeeId, version, async (_tx, now) => {
      const before = factsOf(now.person.statutory);
      // The month that is saved already may stay, however long ago it was.
      if (notPaidFrom && notPaidFrom !== before.notPaidFrom) personMonth('notPaidFrom', notPaidFrom, now);
      if (notPaidFrom && !notPaidReason) throw refused('notPaidReason', 'Write why this person is not paid through payroll.');
      const facts = { disabilityFrom, notPaidFrom, notPaidReason: notPaidFrom && notPaidReason, ptFreeReason: ptFreeReason === undefined ? before.ptFreeReason : ptFreeReason };
      const changes = changedFields(before, facts, ['disabilityFrom', 'notPaidFrom', 'notPaidReason', 'ptFreeReason']);
      if (!changes.length) return null;
      return {
        lines: [{ action: 'PERSON_FACTS_SET', changes }],
        facts: { ...facts, disabilityFrom: disabilityFrom ? parseDay(disabilityFrom) : null, notPaidFrom: notPaidFrom ? monthStart(notPaidFrom) : null },
      };
    });
  }

  /** Said again it counts from today, also when it is the same. */
  setMaternity(user: RequestUser, employeeId: string, { version, paidBy }: SetMaternityDto): Promise<EmployeePayDto> {
    return this.change(user, employeeId, version, async (_tx, { person, today }) => ({
      lines: [{ action: 'PERSON_FACTS_SET', changes: [{ field: 'maternityPaidBy', from: person.statutory?.maternityPaidBy ?? undefined, to: paidBy }] }],
      facts: { maternityPaidBy: paidBy, maternitySaidOn: today },
    }));
  }

  private async change(user: RequestUser, employeeId: string, version: number, work: PersonWork, month?: string): Promise<EmployeePayDto> {
    await logDecided(this.audit, user, await changePerson({ prisma: this.prisma, hrOffice: this.hrOffice }, user, employeeId, version, work));
    return this.of(user, employeeId, month);
  }
}
