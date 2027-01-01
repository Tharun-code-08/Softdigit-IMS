import { Injectable } from '@nestjs/common';
import { AuditAction, type PayslipStatutory, Prisma, RoleName } from '@prisma/client';
import { contentOf, type Table, type TableFile, TYPES } from '../../../common/spreadsheets/table-file';
import type { RequestUser } from '../../../common/types/request-user';
import { requireCompanyId } from '../../../common/utils/shop-scope';
import { PrismaService } from '../../../prisma/prisma.service';
import { shopName } from '../../attendance/people';
import { isSearched } from '../../attendance/report-lines';
import { AuditService } from '../../audit/audit.service';
import { recordHrChange } from '../../employees/hr-history';
import { refused } from '../../hr-setup/refusals';
import { NO_SHOP } from '../../hr-setup/roster.dto';
import { shopOn } from '../../hr-setup/roster-day';
import type { LineDetail } from '../month/month-lines';
import { employedDays, payMonth, type PayMonth } from '../month-pay';
import { monthsLater, monthText } from '../pay-months';
import type { Printed } from '../run/printed';
import { ownersPayslips, seenPayslips } from '../seen-pay';
import { addParts, type CompanyPart, type Costs, costsOf, costsTable, NO_COMPANY_PART, PAY_TITLES, type PayReport, type Register, registerOf, registerTable, type ReportSlip } from './pay-reports';
import type { PayReportAboutDto, PayReportDto, PayReportFileDto } from './pay-reports.dto';

const MOST_MONTHS = 12;
const ZERO = new Prisma.Decimal(0);
const APPROVED = { status: { in: ['APPROVED', 'PAID'] } } satisfies Prisma.PayrollRunWhereInput;
type Answer<T> = { data: T; meta: PayReportAboutDto };
/** `isHidden`: nobody but the Owner sees this payslip. */
type Read = { companyId: string; slips: ReportSlip[]; inOwnersRun: number; adminCharge: Prisma.Decimal | null; isHidden: (slip: ReportSlip) => boolean };
/** Nobody else is told of it: what they do not see is counted in `inOwnersRun`. */
const aboutOf = ({ role }: RequestUser, { inOwnersRun, isHidden }: Read, slips: readonly ReportSlip[]): PayReportAboutDto => ({ inOwnersRun, ...(role === RoleName.OWNER && { holdsHidden: slips.some(isHidden) }) });

/** Every month from the first to the last one. */
function monthsOf({ from, to }: Pick<PayReportDto, 'from' | 'to'>): PayMonth[] {
  if (to < from) throw refused('to', 'The last month cannot be before the first one.');
  const first = payMonth(Number(from.slice(0, 4)), Number(from.slice(5)));
  const months = Array.from({ length: MOST_MONTHS + 1 }, (_, i) => monthsLater(first.start, i)).filter((start) => monthText(start) <= to);
  if (months.length > MOST_MONTHS) throw refused('to', `Choose at most ${MOST_MONTHS} months.`);
  return months.map((start) => payMonth(start.getUTCFullYear(), start.getUTCMonth() + 1));
}

/** What the company paid on top, by a payslip of the new payroll. */
function companyPart(statutory: Pick<PayslipStatutory, 'pfEmployer' | 'pension' | 'insurance' | 'esiEmployer' | 'welfareEmployer'>[], details: (LineDetail | null)[]): CompanyPart {
  const missed = details.flatMap((detail): CompanyPart[] => (detail?.of === 'PF_MISSED'
    ? [{ ...NO_COMPANY_PART, pf: new Prisma.Decimal(detail.employer).plus(detail.paidBy === 'COMPANY' ? detail.employee : 0), pension: new Prisma.Decimal(detail.pension), insurance: new Prisma.Decimal(detail.insurance) }]
    : []));
  return addParts([...statutory.map(({ pfEmployer, pension, insurance, esiEmployer, welfareEmployer }) => ({ pf: pfEmployer ?? ZERO, pension: pension ?? ZERO, insurance: insurance ?? ZERO, esi: esiEmployer ?? ZERO, welfareFund: welfareEmployer })), ...missed]);
}

/** The reports about pay, from the approved runs of both payrolls. Whoever only the Owner sees is left out for others, and how many are is said. */
@Injectable()
export class PayReportsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  async register(user: RequestUser, asked: PayReportDto): Promise<Answer<Register>> {
    const read = await this.read(user, asked);
    return { data: registerOf(read.slips), meta: aboutOf(user, read, read.slips) };
  }

  async costs(user: RequestUser, asked: PayReportDto): Promise<Answer<Costs>> {
    const read = await this.read(user, asked);
    return { data: costsOf(read.slips, read.adminCharge), meta: aboutOf(user, read, read.slips) };
  }

  /** The lines in the history and the log come first: without them, no file. */
  async file(user: RequestUser, report: PayReport, { format, search: typed, ...asked }: PayReportFileDto): Promise<TableFile> {
    const search = report === 'salary-register' ? (typed?.trim() ?? '') : '';
    const read = await this.read(user, asked);
    const { companyId, adminCharge } = read;
    const shown = read.slips.filter((slip) => isSearched(slip, search));
    const about = aboutOf(user, read, shown);
    const table: Table = report === 'salary-register' ? registerTable(registerOf(shown), about) : costsTable(costsOf(shown, adminCharge), about);
    // The page is only for a PDF, which is not offered.
    const content = await contentOf(table, format, PAY_TITLES[report], async () => '');
    const period = asked.from === asked.to ? asked.from : `${asked.from} to ${asked.to}`;
    // No number of people: the Owner's file can have more of them than others know of.
    await this.prisma.$transaction((tx) => recordHrChange(tx, user, { action: 'PAY_REPORT_EXPORTED', changes: [{ field: 'report', to: report }, { field: 'period', to: period }] }));
    await this.audit.logRequired({
      companyId, userId: user.id, action: AuditAction.EXPORT_REPORT, entityType: 'PAYROLL_REPORT',
      newValues: { report, format, from: asked.from, to: asked.to, ...(asked.shopId && { shopId: asked.shopId }), ...(search && { searched: true }) },
    });
    return { name: `${report}-${asked.from}${asked.from === asked.to ? '' : `-to-${asked.to}`}.${format}`, type: TYPES[format], content };
  }

  private async read(user: RequestUser, { shopId, ...asked }: PayReportDto): Promise<Read> {
    const companyId = requireCompanyId(user);
    const months = monthsOf(asked);
    await shopName(this.prisma, companyId, shopId);
    const isOwner = user.role === RoleName.OWNER;
    const inMonths = { companyId, run: APPROVED, OR: months.map(({ start }) => ({ forYear: start.getUTCFullYear(), forMonth: start.getUTCMonth() + 1 })) } satisfies Prisma.PayslipWhereInput;
    const [payslips, owners, runs, shops] = await Promise.all([
      this.prisma.payslip.findMany({
        where: { AND: [inMonths, seenPayslips(user)] },
        select: {
          id: true, employeeId: true, forYear: true, forMonth: true, gross: true, deductions: true, net: true, printed: true, run: { select: { type: true, method: true, ownerOnly: true } },
          lines: { select: { name: true, type: true, kind: true, amount: true, detail: true }, orderBy: [{ kind: 'asc' }, { createdAt: 'asc' }, { name: 'asc' }] },
          statutory: { select: { pfEmployer: true, pension: true, insurance: true, esiEmployer: true, welfareEmployer: true } },
          employee: { select: { name: true, employeeCode: true, joiningDate: true, exitDate: true, payHiddenAt: true, shopId: true, homeShops: { select: { validFrom: true, shopId: true } } } },
        },
      }),
      isOwner ? [] : this.prisma.payslip.findMany({ where: { AND: [inMonths, ownersPayslips] }, select: { employeeId: true }, distinct: ['employeeId'] }),
      this.prisma.payrollRun.findMany({ where: { companyId, ...APPROVED, ...(isOwner ? {} : { ownerOnly: false }), OR: months.map(({ start }) => ({ periodYear: start.getUTCFullYear(), periodMonth: start.getUTCMonth() + 1 })) }, select: { method: true, pfAdmin: true } }),
      this.prisma.shop.findMany({ where: { companyId }, select: { id: true, shopName: true } }),
    ]);
    const shopOf = new Map(shops.map(({ id, shopName: name }) => [id, { id, name }]));
    /** A payslip of the new payroll keeps its shop: a move that is entered later does not change a month that was approved. */
    const shopOfSlip = (kept: Printed | null, now: string | null) => {
      const home = (now && shopOf.get(now)) || null;
      if (kept?.shopId) return shopOf.get(kept.shopId) ?? home;
      // Payslips from before have only the name.
      if (!kept || kept.shop === (home?.name ?? null)) return home;
      if (kept.shop === null) return null;
      const [named, ...others] = [...shopOf.values()].filter(({ name }) => name === kept.shop);
      // The shop has another name by now, or two have this one.
      return named && !others.length ? named : home;
    };
    const slips = payslips.map(({ id, employeeId, forYear, forMonth, printed, run, lines, statutory, employee, ...totals }): ReportSlip => {
      const month = payMonth(forYear, forMonth);
      const { homeShops, shopId: ownShop } = employee;
      const home = shopOn({ homeShops: homeShops.length ? homeShops : [{ validFrom: null, shopId: ownShop }] }, employedDays(employee, month)?.to ?? month.end);
      // As it was at the review: a name can change later.
      const kept = printed as Printed | null;
      const { name, employeeCode } = kept ?? employee;
      return {
        ...totals, id, employeeId, name, employeeCode, month: monthText(month.start), type: run.type, shop: shopOfSlip(kept, home),
        lines, takenBack: lines.filter(({ kind }) => kind === 'OVERPAID').reduce((all, { amount }) => all.plus(amount), ZERO), company: run.method === 'FULL' ? companyPart(statutory, lines.map(({ detail }) => detail as LineDetail | null)) : null,
      };
    });
    slips.sort((a, b) => a.month.localeCompare(b.month) || a.name.localeCompare(b.name) || a.id.localeCompare(b.id));
    // As ownersPayslips says it in the database.
    const hidden = new Set(payslips.filter(({ run, employee }) => run.ownerOnly || employee.payHiddenAt !== null).map(({ id }) => id));
    // The older payroll knows no admin charge.
    const charged = runs.filter(({ method }) => method === 'FULL');
    return {
      companyId, inOwnersRun: owners.length, slips: slips.filter(({ shop }) => !shopId || (shopId === NO_SHOP ? !shop : shop?.id === shopId)),
      // It is for the whole company, and from it anybody could work out the wages of the people who are left out.
      adminCharge: owners.length || shopId || !charged.length ? null : charged.reduce((all, { pfAdmin }) => all.plus(pfAdmin), ZERO),
      isHidden: ({ id }) => hidden.has(id),
    };
  }
}
