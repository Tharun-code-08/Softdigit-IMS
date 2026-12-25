import { Injectable } from '@nestjs/common';
import type { HrPersonStatutory } from '@prisma/client';
import { HrOffice, isOwnerOrHr } from '../../../common/auth/hr-office.service';
import type { RequestUser } from '../../../common/types/request-user';
import { requireCompanyId } from '../../../common/utils/shop-scope';
import { companyToday } from '../../../common/utils/tenant-today';
import { PrismaService } from '../../../prisma/prisma.service';
import { AuditService } from '../../audit/audit.service';
import { changedFields } from '../../employees/hr-history';
import { refused } from '../../hr-setup/refusals';
import { amountsOn, pricedLines } from '../pay-amounts';
import { formatDay, parseDay } from '../pay-lines';
import { monthsLater, monthStart, monthText } from '../pay-months';
import { PayrollService } from '../payroll.service';
import { changePerson, decideEsi, decidePf, logDecided, mayDecide, personMonth, type PersonWork } from './change-person';
import { loadCoverFacts, monthAsked } from './cover-facts';
import { coverSpan, later, openCovers } from './covers';
import type { EmployeePayDto, SetEsiDto, SetFactsDto, SetPfDto } from './employee-pay.dto';
import { decisions, fullMonth, inOrOut, money, shownOpen } from './pay-view';

const NO_FACTS = { disabilityFrom: null, notPaidFrom: null, notPaidReason: null };
const factsOf = (row: HrPersonStatutory | null) => (row ? {
  disabilityFrom: row.disabilityFrom && formatDay(row.disabilityFrom), notPaidFrom: row.notPaidFrom && monthText(row.notPaidFrom), notPaidReason: row.notPaidReason,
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
    const span = coverSpan(monthAsked(company, month, today), today);
    const thisMonth = monthsLater(today, 0);
    const now = later(span.from, thisMonth);
    const seesAll = isOwnerOrHr(user);
    // Everybody else hears of ESI as it is today, whatever month the page is about.
    const esiMonth = seesAll ? now : thisMonth;
    const open = seesAll ? openCovers(person, company, span.from, span.to) : { pf: null, esi: null };

    const writers = [...person.entries.map(({ createdById }) => createdById), ...[...person.pf, ...person.esi].map(({ enteredById }) => enteredById)];
    const users = await this.prisma.user.findMany({ where: { id: { in: writers.filter((id) => id !== null) } }, select: { id: true, name: true } });
    const nameOf = (id: string) => users.find((one) => one.id === id)?.name ?? 'A former user';
    const entered = ({ reason, enteredById, enteredAt }: { reason: string | null; enteredById: string; enteredAt: Date }) =>
      ({ reason: seesAll ? reason : null, by: nameOf(enteredById), at: enteredAt.toISOString() });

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
      esi: company.esiSince && {
        covers: decisions(seesAll ? person.esi : inOrOut(person.esi, esiMonth), esiMonth).map((one) => ({ month: monthText(one.month), state: one.state, cover: one.cover, until: one.until && formatDay(one.until), ...(seesAll ? entered(one) : { reason: null, by: null, at: null }) })),
        open: shownOpen(open.esi),
      },
      facts: seesAll ? factsOf(person.statutory) : null,
    };
  }

  setPf(user: RequestUser, employeeId: string, { version, ...sent }: SetPfDto): Promise<EmployeePayDto> {
    return this.change(user, employeeId, version, async (tx, now) => ({ lines: [await decidePf(tx, user, now, sent)] }));
  }

  setEsi(user: RequestUser, employeeId: string, { version, ...sent }: SetEsiDto): Promise<EmployeePayDto> {
    return this.change(user, employeeId, version, async (tx, now) => ({ lines: [await decideEsi(tx, user, now, sent)] }));
  }

  setFacts(user: RequestUser, employeeId: string, { version, disabilityFrom, notPaidFrom, notPaidReason }: SetFactsDto): Promise<EmployeePayDto> {
    return this.change(user, employeeId, version, async (_tx, now) => {
      const before = factsOf(now.person.statutory);
      // The month that is saved already may stay, however long ago it was.
      if (notPaidFrom && notPaidFrom !== before.notPaidFrom) personMonth('notPaidFrom', notPaidFrom, now);
      if (notPaidFrom && !notPaidReason) throw refused('notPaidReason', 'Write why this person is not paid through payroll.');
      const facts = { disabilityFrom, notPaidFrom, notPaidReason: notPaidFrom && notPaidReason };
      const changes = changedFields(before, facts, ['disabilityFrom', 'notPaidFrom', 'notPaidReason']);
      if (!changes.length) return null;
      return {
        lines: [{ action: 'PERSON_FACTS_SET', changes }],
        facts: { ...facts, disabilityFrom: disabilityFrom ? parseDay(disabilityFrom) : null, notPaidFrom: notPaidFrom ? monthStart(notPaidFrom) : null },
      };
    });
  }

  private async change(user: RequestUser, employeeId: string, version: number, work: PersonWork): Promise<EmployeePayDto> {
    if (await changePerson({ prisma: this.prisma, hrOffice: this.hrOffice }, user, employeeId, version, work)) await logDecided(this.audit, user, employeeId);
    return this.of(user, employeeId);
  }
}
