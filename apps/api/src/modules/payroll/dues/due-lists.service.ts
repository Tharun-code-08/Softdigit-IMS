import { Injectable } from '@nestjs/common';
import { AuditAction, Prisma, RoleName } from '@prisma/client';
import { contentOf, type Table, type TableFile, TYPES } from '../../../common/spreadsheets/table-file';
import type { RequestUser } from '../../../common/types/request-user';
import { PrismaService } from '../../../prisma/prisma.service';
import { AuditService } from '../../audit/audit.service';
import { openEmployeeSecret } from '../../employees/employee-secrets';
import { recordHrChange } from '../../employees/hr-history';
import { lawOn, loadLawValues, TAMIL_NADU } from '../../hr-settings/law-values';
import { refused } from '../../hr-setup/refusals';
import { shopOn } from '../../hr-setup/roster-day';
import { versionOn } from '../../hr-setup/shift-times';
import type { LineDetail } from '../month/month-lines';
import { employedDays } from '../month-pay';
import { monthInWords, monthText } from '../pay-months';
import { groupBy } from '../run-staff';
import { halfYearInWords } from '../statutory/professional-tax';
import { named } from './due-kinds';
import { noDue } from './due-refusals';
import { type DueFacts, holdsOwnersPay, takenBefore } from './due-rules';
import type { MakeDueListDto } from './dues.dto';
import { APPROVED } from './dues.loader';
import { DuesService } from './dues.service';
import { fundTable, incomeTaxTable, type ListedPerson, placeTable, type WithoutShare } from './tax-lists';
import { type WelfareCounts, welfareFundCounts } from './welfare-fund';

type About = { name: string; title: string; place?: string; table: Table };

/** The lists behind professional tax, the welfare fund and income tax, as a file to type from at the office or the portal. */
@Injectable()
export class DueListsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly dues: DuesService,
  ) {}

  /** The lines in the history and the log come first: without them, no file. */
  async make(user: RequestUser, id: string, { format, placeId }: MakeDueListDto): Promise<TableFile> {
    const { companyId, due, facts, loaded } = await this.dues.open(user, id);
    const isOwner = user.role === RoleName.OWNER;
    const { name, title, place, table } = await this.listOf(companyId, facts, isOwner, takenBefore(due, loaded), placeId);
    // The page is only for a PDF, which is not offered.
    const content = await contentOf(table, format, title, async () => '');
    const ownerOnly = isOwner && holdsOwnersPay(facts);
    await this.prisma.$transaction((tx) => recordHrChange(tx, user, { action: 'PAY_DUE_LIST_MADE', ownerOnly, changes: [...named(due), ...(place ? [{ field: 'place', to: place }] : [])] }));
    // Others than the Owner read the general log: nothing in it says that the Owner took a list with more people.
    if (!ownerOnly) await this.audit.logRequired({ companyId, userId: user.id, action: AuditAction.EXPORT_REPORT, entityType: 'PAYROLL_DUE', newValues: { due: due.kind, month: monthText(due.period), format } });
    return { name: `${name}-${monthText(due.period)}.${format}`, type: TYPES[format], content };
  }

  private async listOf(companyId: string, facts: DueFacts, isOwner: boolean, before: Date | null, placeId?: string): Promise<About> {
    const { due, parts, owners } = facts;
    const inOwnersRun = isOwner ? 0 : owners.size;
    switch (due.kind) {
      case 'PROFESSIONAL_TAX': {
        const place = parts.pt.find((part) => part.place.id === placeId)?.place;
        if (!place) throw refused('placeId', 'Choose a place from the list.');
        const now = await this.prisma.hrLocalBody.findFirst({ where: { id: place.id, companyId }, select: { kind: true } });
        const people = await this.peopleOf(companyId, parts.pt.filter((part) => part.place.id === place.id).map(({ employeeId }) => employeeId));
        // A name in Tamil letters has nothing for the name of a file.
        const slug = place.name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
        return { name: ['professional-tax', slug].filter(Boolean).join('-'), title: 'Professional tax', place: place.name, table: placeTable(parts.pt, { ...place, kind: now?.kind ?? null }, halfYearInWords(due.period), people, inOwnersRun, before) };
      }
      case 'WELFARE_FUND': {
        const { counts, withoutShare } = await this.fundCounts(companyId, facts, isOwner);
        const people = await this.peopleOf(companyId, [...counts.leftOutPeople, ...withoutShare].map(({ employeeId }) => employeeId));
        return { name: 'welfare-fund', title: 'Welfare fund', table: fundTable(counts, withoutShare, people, inOwnersRun) };
      }
      case 'INCOME_TAX': {
        const payOf = await this.taxablePay(parts.income.map(({ payslipId }) => payslipId));
        const rows = [...parts.income].sort((a, b) => a.month.getTime() - b.month.getTime()).map(({ employeeId, payslipId, month, tax }) => ({ employeeId, month: monthInWords(month), pay: payOf(payslipId), tax }));
        return { name: 'income-tax', title: 'Income tax', table: incomeTaxTable(rows, await this.peopleOf(companyId, rows.map(({ employeeId }) => employeeId)), inOwnersRun) };
      }
      default:
        throw noDue();
    }
  }

  private async peopleOf(companyId: string, ids: string[]): Promise<(employeeId: string) => ListedPerson> {
    const rows = await this.prisma.employee.findMany({
      where: { companyId, id: { in: ids } },
      select: { id: true, name: true, employeeCode: true, gender: true, email: true, phone: true, designation: true, department: { select: { name: true } }, secrets: { where: { kind: 'PAN' } } },
    });
    const people = new Map(rows.map(({ id: employeeId, department, secrets: [pan], ...person }) => [employeeId, { ...person, employeeId, department: department?.name ?? null, pan: pan ? openEmployeeSecret(pan) : null }]));
    return (employeeId) => people.get(employeeId)!;
  }

  private async taxablePay(payslipIds: string[]): Promise<(payslipId: string) => Prisma.Decimal> {
    const lines = groupBy(await this.prisma.payslipLine.findMany({ where: { payslipId: { in: payslipIds }, type: 'EARNING', taxable: true }, select: { payslipId: true, amount: true, detail: true } }), ({ payslipId }) => payslipId);
    // Arrears say themselves how much of them is taxable.
    const taxableOf = ({ amount, detail: stored }: { amount: Prisma.Decimal; detail: Prisma.JsonValue }) => {
      const detail = stored as LineDetail | null;
      return detail?.of === 'ARREARS' ? detail.taxable : amount;
    };
    return (payslipId) => (lines.get(payslipId) ?? []).reduce((all, line) => all.plus(taxableOf(line)), new Prisma.Decimal(0));
  }

  /**
   * By the records of now, for the people in Tamil Nadu. Whom the run has paid for is in the fund, whatever the pay of now says. Whoever
   * counts for it and has no share in the amount is named with the reason, so that the counts and the amount can be compared.
   */
  private async fundCounts(companyId: string, { due, parts, owners }: DueFacts, isOwner: boolean): Promise<{ counts: WelfareCounts; withoutShare: WithoutShare[] }> {
    const { month } = due;
    const [law, payroll, shops, payslips, employees] = await Promise.all([
      loadLawValues(this.prisma), this.prisma.hrPayroll.findUnique({ where: { companyId }, select: { defaultShopId: true } }),
      this.prisma.shop.findMany({ where: { companyId }, select: { id: true, hrRules: { select: { state: true } } } }),
      this.prisma.payslip.findMany({ where: { companyId, run: APPROVED, forYear: month.start.getUTCFullYear(), forMonth: month.start.getUTCMonth() + 1 }, select: { employeeId: true } }),
      this.prisma.employee.findMany({
        where: { companyId },
        select: {
          statutory: { select: { notPaidFrom: true } },
          id: true, joiningDate: true, exitDate: true, status: true, isActive: true, payHiddenAt: true, shopId: true, employmentType: true,
          jobLines: { select: { validFrom: true, legalGroup: true, employmentType: true, apprentice: true } }, homeShops: { select: { validFrom: true, shopId: true } },
        },
      }),
    ]);
    const who = lawOn(law, 'LWF_WHO', TAMIL_NADU, month.end);
    if (!who) throw noDue();
    const stateOf = new Map(shops.map(({ id, hrRules }) => [id, hrRules?.state ?? null]));
    const [inFund, taken] = [new Set(parts.fund.map(({ employeeId }) => employeeId)), new Set(parts.fund.filter(({ employee }) => employee.gt(0)).map(({ employeeId }) => employeeId))];
    const [counted, isPaid] = [new Set<string>(), new Set(payslips.map(({ employeeId }) => employeeId))];
    const people = employees.map(({ id: employeeId, payHiddenAt, shopId, jobLines, homeShops, employmentType, statutory: _statutory, ...person }) => {
      const isPaidFor = inFund.has(employeeId);
      const job = isPaidFor ? undefined : versionOn(jobLines, month.end);
      const state = stateOf.get(shopOn({ homeShops: homeShops.length ? homeShops : [{ validFrom: null, shopId }] }, month.end) ?? payroll?.defaultShopId ?? '');
      if ((!state || state === TAMIL_NADU) && (isOwner || !(payHiddenAt || owners.has(employeeId)))) counted.add(employeeId);
      return {
        ...person, employeeId, legalGroup: job?.legalGroup ?? null, employmentType: isPaidFor ? 'FULL_TIME' as const : (job?.employmentType ?? employmentType), apprentice: job?.apprentice ?? false, shareTaken: taken.has(employeeId),
        // Only asked for a supervisor. An approved run that has paid nothing for one has found higher wages. Without such a run nobody knows.
        fullMonthlyWages: new Prisma.Decimal(isPaid.has(employeeId) ? who.supervisorUpTo + 1 : 0),
      };
    });
    // Whether the company is in the fund the run has decided. A record that was corrected since then can say that there were fewer people.
    const isInFund = parts.fund.length > 0;
    const counts = welfareFundCounts(people, due.period.getUTCFullYear(), { ...who, month: month.start.getUTCMonth() + 1, ...(isInFund && { people: 0 }) }, ({ employeeId }) => counted.has(employeeId));
    if (!counts) throw noDue();
    const leftOut = new Set(counts.leftOutPeople.map(({ employeeId }) => employeeId));
    const lastDay = { start: month.end, end: month.end, days: 1 };
    const withoutShare = employees.filter((person) => counted.has(person.id) && !leftOut.has(person.id) && !inFund.has(person.id) && employedDays(person, lastDay)).map(({ id: employeeId, statutory }): WithoutShare => {
      const isElsewhere = !!statutory?.notPaidFrom && statutory.notPaidFrom <= month.end;
      return { employeeId, why: isElsewhere ? 'Not paid through payroll' : isPaid.has(employeeId) ? 'The run has no share for this person' : `No approved payslip for ${monthInWords(month.start)}` };
    });
    return { counts, withoutShare };
  }
}

