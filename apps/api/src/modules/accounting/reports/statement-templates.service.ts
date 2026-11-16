import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { AuditAction, Prisma, StatementBasis, StatementRowKind } from '@prisma/client';
import { DEFAULT_FISCAL_YEAR_START_MONTH } from '../../../common/utils/business-date';
import type { RequestUser } from '../../../common/types/request-user';
import { PrismaService } from '../../../prisma/prisma.service';
import { AuditService } from '../../audit/audit.service';
import { reportCsvCell } from '../../reports/report-csv';
import { AccountingReportsService } from './accounting-reports.service';
import type { RunStatementQueryDto, SaveStatementTemplateDto, StatementRowDto } from './dto/statement-template.dto';
import { topGroupId } from './financial-analysis';
import { balanceOf, GlBalancesService } from './gl-balances.service';
import { addDays, type ChartAccount, MAX_COLUMNS, periodColumns } from './statement-builders';
import { rowsProblem, runTemplate, type TemplateRow } from './statement-template';

const iso = (d: Date) => d.toISOString().slice(0, 10);
const day = (isoDate: string) => new Date(`${isoDate}T00:00:00.000Z`);
const withRows = { rows: { orderBy: { lineNo: 'asc' } } } satisfies Prisma.FinancialStatementTemplateInclude;
type TemplateWithRows = Prisma.FinancialStatementTemplateGetPayload<{ include: typeof withRows }>;
const SAMPLE_NAME = 'Management profit and loss';

/**
 * Custom financial statements (accounting roadmap 8.1c): layouts a company designs itself, row by row (headings, sums
 * of chosen accounts, groups or account types, and formulas over other rows), run over any range from the ledger, as
 * the profit and loss reads it (each period's movement, year-end closings left out) or as the balance sheet reads it
 * (the position at each period's end).
 */
@Injectable()
export class StatementTemplatesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly reports: AccountingReportsService,
    private readonly balances: GlBalancesService,
  ) {}

  async list(companyId: string) {
    const rows = await this.prisma.financialStatementTemplate.findMany({ where: { companyId }, include: { _count: { select: { rows: true } } }, orderBy: { name: 'asc' } });
    return rows.map((t) => ({ id: t.id, name: t.name, description: t.description, basis: t.basis, rows: t._count.rows, updatedAt: t.updatedAt }));
  }

  async get(companyId: string, id: string) {
    return view(await this.load(companyId, id));
  }

  async create(user: RequestUser, companyId: string, dto: SaveStatementTemplateDto) {
    const rows = await this.check(companyId, dto);
    const created = await this.unique(dto.name, () =>
      this.prisma.financialStatementTemplate.create({ data: { companyId, ...fields(dto), createdById: user.id, rows: { create: rowData(companyId, rows) } }, include: withRows }),
    );
    await this.audit.logTenant(user, { action: AuditAction.CREATE, entityType: 'FINANCIAL_STATEMENT_TEMPLATE', entityId: created.id, newValues: { name: created.name, rows: rows.length } });
    return view(created);
  }

  /** Replaces a template (the whole of it is sent). */
  async update(user: RequestUser, companyId: string, id: string, dto: SaveStatementTemplateDto) {
    await this.load(companyId, id);
    const rows = await this.check(companyId, dto);
    const updated = await this.prisma.$transaction(async (tx) => {
      await tx.financialStatementRow.deleteMany({ where: { templateId: id } });
      return this.unique(dto.name, () => tx.financialStatementTemplate.update({ where: { id }, data: { ...fields(dto), updatedById: user.id, rows: { create: rowData(companyId, rows) } }, include: withRows }));
    });
    await this.audit.logTenant(user, { action: AuditAction.UPDATE, entityType: 'FINANCIAL_STATEMENT_TEMPLATE', entityId: id, newValues: { name: updated.name, rows: rows.length } });
    return view(updated);
  }

  async remove(user: RequestUser, companyId: string, id: string) {
    const current = await this.load(companyId, id);
    await this.prisma.financialStatementTemplate.delete({ where: { id } });
    await this.audit.logTenant(user, { action: AuditAction.DELETE, entityType: 'FINANCIAL_STATEMENT_TEMPLATE', entityId: id, oldValues: { name: current.name } });
    return { deleted: true };
  }

  /**
   * A ready-made management profit and loss to start from: direct income and expenses, gross profit and its margin,
   * other income, overheads, net profit and its margin, on the chart's own groups.
   */
  async createSample(user: RequestUser, companyId: string) {
    const chart = await this.chart(companyId);
    const group = (key: string) => topGroupId(chart, key);
    const [direct, cost, other, overheads] = [group('sales'), group('cost_of_goods_sold'), group('interest_income'), group('office_rent')];
    if (!direct || !cost || !overheads) throw new BadRequestException('The chart lacks the groups the sample uses (above Sales, Cost of Goods Sold and Office Rent): set up a template of your own');
    const taken = new Set((await this.prisma.financialStatementTemplate.findMany({ where: { companyId }, select: { name: true } })).map((t) => t.name));
    let name = SAMPLE_NAME;
    for (let n = 2; taken.has(name); n++) name = `${SAMPLE_NAME} (${n})`;
    const rows: StatementRowDto[] = [
      { kind: 'HEADING', label: 'Trading' },
      { kind: 'ACCOUNTS', label: 'Sales and direct income', code: 'REV', accountIds: [direct], creditPositive: true, indent: 1 },
      { kind: 'ACCOUNTS', label: 'Direct expenses', code: 'DIRECT', accountIds: [cost], indent: 1 },
      { kind: 'FORMULA', label: 'Gross profit', code: 'GP', formula: 'REV - DIRECT', bold: true },
      { kind: 'FORMULA', label: 'Gross margin', code: 'GPM', formula: 'GP / REV * 100', isPercent: true, indent: 1 },
      { kind: 'HEADING', label: 'Overheads' },
      ...(other ? [{ kind: 'ACCOUNTS' as const, label: 'Other income', code: 'OTHER', accountIds: [other], creditPositive: true, indent: 1 }] : []),
      { kind: 'ACCOUNTS', label: 'Indirect expenses', code: 'OVER', accountIds: [overheads], indent: 1 },
      { kind: 'FORMULA', label: 'Net profit', code: 'NP', formula: other ? 'GP + OTHER - OVER' : 'GP - OVER', bold: true },
      { kind: 'FORMULA', label: 'Net margin', code: 'NPM', formula: other ? 'NP / (REV + OTHER) * 100' : 'NP / REV * 100', isPercent: true, indent: 1 },
    ];
    return this.create(user, companyId, { name, description: 'Gross and net profit with their margins, on the chart’s own groups', basis: StatementBasis.PERIOD, rows });
  }

  /** Runs a template over a range: one column per period, every shown row's value in each. */
  async run(companyId: string, id: string, query: RunStatementQueryDto) {
    const template = await this.load(companyId, id);
    const { from, to } = await this.reports.range(companyId, query.from, query.to);
    if (query.shopId && !(await this.prisma.shop.findFirst({ where: { id: query.shopId, companyId }, select: { id: true } }))) throw new BadRequestException('Shop not found');
    const [settings, chart] = await Promise.all([this.prisma.accountingSettings.findUnique({ where: { companyId }, select: { fiscalYearStartMonth: true } }), this.chart(companyId)]);
    const periodicity = query.periodicity ?? 'YEARLY';
    const columns = periodColumns(from, to, periodicity, settings?.fiscalYearStartMonth ?? DEFAULT_FISCAL_YEAR_START_MONTH);
    if (columns.length > MAX_COLUMNS) throw new BadRequestException(`Choose a shorter range or a longer period: at most ${MAX_COLUMNS} columns`);

    let amountOf: (accountId: string, column: number) => Prisma.Decimal;
    if (template.basis === StatementBasis.BALANCE) {
      const totals = await Promise.all(columns.map((c) => this.balances.totalsThrough(companyId, day(c.to), query.shopId)));
      amountOf = (accountId, c) => balanceOf(totals[c], accountId);
    } else {
      const ends = [addDays(day(columns[0].from), -1), ...columns.map((c) => day(c.to))];
      const [totals, yearEnd] = await Promise.all([
        Promise.all(ends.map((end) => this.balances.totalsThrough(companyId, end, query.shopId))),
        Promise.all(columns.map((c) => this.balances.yearEndTotals(companyId, day(c.from), day(c.to), query.shopId))),
      ]);
      amountOf = (accountId, c) => balanceOf(totals[c + 1], accountId).sub(balanceOf(totals[c], accountId)).sub(balanceOf(yearEnd[c], accountId));
    }
    const rows = template.rows.map(templateRow);
    const values = runTemplate(rows, chart as ChartAccount[], columns.length, amountOf);
    return {
      template: { id: template.id, name: template.name, description: template.description, basis: template.basis },
      from: iso(from),
      to: iso(to),
      periodicity,
      shopId: query.shopId ?? null,
      columns,
      rows: template.rows
        .map((row, i) => ({
          lineNo: row.lineNo,
          kind: row.kind,
          label: row.label,
          code: row.code,
          bold: row.bold,
          indent: row.indent,
          isPercent: row.isPercent,
          hidden: row.hidden,
          values: values[i].map((v) => (v === null ? null : v.toFixed(2))),
        }))
        .filter((r) => !r.hidden),
    };
  }

  async runCsv(companyId: string, id: string, query: RunStatementQueryDto) {
    const report = await this.run(companyId, id, query);
    const header = ['Line', ...report.columns.map((c) => c.label)];
    const lines = report.rows.map((r) => [`${'  '.repeat(r.indent)}${r.label}${r.isPercent ? ' %' : ''}`, ...(r.kind === StatementRowKind.HEADING ? report.columns.map(() => '') : r.values.map((v) => (v === null ? '' : Number(v))))]);
    const slug = report.template.name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'statement';
    return { filename: `${slug}-${report.from}-to-${report.to}.csv`, content: `${[header, ...lines].map((line) => line.map((cell) => reportCsvCell(cell)).join(',')).join('\n')}\n` };
  }

  // ---------------------------------------------------------------------------------------------------------------

  private async load(companyId: string, id: string): Promise<TemplateWithRows> {
    const template = await this.prisma.financialStatementTemplate.findFirst({ where: { id, companyId }, include: withRows });
    if (!template) throw new NotFoundException('Statement template not found');
    return template;
  }

  private chart(companyId: string) {
    return this.prisma.glAccount.findMany({ where: { companyId }, select: { id: true, code: true, name: true, parentId: true, rootType: true, accountType: true, isGroup: true, templateKey: true } });
  }

  /** The rows as a template stores them, checked: the rules, and the accounts chosen being this company's. */
  private async check(companyId: string, dto: SaveStatementTemplateDto): Promise<StatementRowDto[]> {
    const rows = dto.rows.map((r) => ({
      ...r,
      label: r.label.trim(),
      code: r.code?.trim().toUpperCase() || null,
      formula: r.kind === StatementRowKind.FORMULA ? r.formula?.trim() || null : null,
      accountIds: r.kind === StatementRowKind.ACCOUNTS ? [...new Set(r.accountIds ?? [])] : [],
      accountTypes: r.kind === StatementRowKind.ACCOUNTS ? [...new Set(r.accountTypes ?? [])] : [],
    }));
    const problem = rowsProblem(rows.map((r) => templateRow(r)));
    if (problem) throw new BadRequestException(problem);
    const ids = [...new Set(rows.flatMap((r) => r.accountIds))];
    if (ids.length) {
      const found = await this.prisma.glAccount.count({ where: { companyId, id: { in: ids } } });
      if (found !== ids.length) throw new BadRequestException('A row names an account that is not in this company’s chart');
    }
    return rows;
  }

  private async unique<T>(name: string, write: () => Promise<T>): Promise<T> {
    try {
      return await write();
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') throw new ConflictException(`There is already a statement called ${name.trim()}`);
      throw error;
    }
  }
}

function fields(dto: SaveStatementTemplateDto) {
  return { name: dto.name.trim(), description: dto.description?.trim() || null, basis: dto.basis ?? StatementBasis.PERIOD };
}

function rowData(companyId: string, rows: StatementRowDto[]) {
  return rows.map((r, i) => ({
    companyId,
    lineNo: i + 1,
    kind: r.kind,
    label: r.label,
    code: r.code ?? null,
    accountIds: r.accountIds ?? [],
    accountTypes: r.accountTypes ?? [],
    creditPositive: r.creditPositive ?? false,
    formula: r.formula ?? null,
    isPercent: r.isPercent ?? false,
    bold: r.bold ?? false,
    indent: r.indent ?? 0,
    hidden: r.hidden ?? false,
  }));
}

const templateRow = (r: { kind: StatementRowKind; label: string; code?: string | null; accountIds?: string[]; accountTypes?: string[]; creditPositive?: boolean; formula?: string | null }): TemplateRow => ({
  kind: r.kind,
  label: r.label,
  code: r.code ?? null,
  accountIds: r.accountIds ?? [],
  accountTypes: r.accountTypes ?? [],
  creditPositive: r.creditPositive ?? false,
  formula: r.formula ?? null,
});

function view(t: TemplateWithRows) {
  return {
    id: t.id,
    name: t.name,
    description: t.description,
    basis: t.basis,
    rows: t.rows.map((r) => ({
      lineNo: r.lineNo,
      kind: r.kind,
      label: r.label,
      code: r.code,
      accountIds: r.accountIds,
      accountTypes: r.accountTypes,
      creditPositive: r.creditPositive,
      formula: r.formula,
      isPercent: r.isPercent,
      bold: r.bold,
      indent: r.indent,
      hidden: r.hidden,
    })),
  };
}
