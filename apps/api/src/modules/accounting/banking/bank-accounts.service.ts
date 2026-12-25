import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { AuditAction, BankAccountKind, BankTransactionStatus, GlAccountType, Prisma } from '@prisma/client';
import type { RequestUser } from '../../../common/types/request-user';
import { clampTake } from '../../../common/utils/pagination';
import { PrismaService } from '../../../prisma/prisma.service';
import { AuditService } from '../../audit/audit.service';
import { detectHeaderRow, detectKind, FileRejectedError, type ParsedSheet, parseSpreadsheet, sanitizeFileName, sha256 } from '../../../common/spreadsheets/file-inspection';
import { ChartOfAccountsService } from '../chart/chart-of-accounts.service';
import { type DateOrder, detectDateOrder, readStatementRows, STATEMENT_FIELDS, type StatementMapping, type StatementRow, statementKeys, suggestStatementMapping } from './bank-statement';

/** A statement line with the key that makes it the same line each time it comes in. */
export type KeyedStatementRow = { readonly row: Omit<StatementRow, 'line'>; readonly key: string };

/** Where a statement came from: a file, or a feed such as a payment provider's account. */
type StatementSource = { fileName: string; fileHash: string; format: string; sheet: string | null; headerRow: number; mapping: Prisma.InputJsonObject; dateOrder: string; skipped: number };

const IFSC = /^[A-Z]{4}0[A-Z0-9]{6}$/;
const SWIFT = /^[A-Z]{6}[A-Z0-9]{2}([A-Z0-9]{3})?$/;
const ACCOUNT_NUMBER = /^[A-Z0-9]{6,20}$/;
/** The most rows read from one statement. */
const MAX_STATEMENT_ROWS = 20_000;
const SAMPLE_ROWS = 10;

export type BankAccountInput = {
  bankName: string;
  branch?: string | null;
  accountHolder?: string | null;
  accountNumber: string;
  ifsc?: string | null;
  swift?: string | null;
  kind?: BankAccountKind;
  shopId?: string | null;
  isDefault?: boolean;
};
export type StatementFile = { originalname: string; mimetype: string; buffer: Buffer };
export type StatementOptions = { sheet?: string; headerRow: number; mapping: StatementMapping; dateOrder: DateOrder };

const accountInclude = { glAccount: { select: { id: true, code: true, name: true } }, shop: { select: { id: true, shopName: true } } } as const;
const blank = (v: string | null | undefined) => (v?.trim() ? v.trim() : null);

/**
 * Company bank accounts and their statements (accounting roadmap slice 5.1). A bank account carries the bank's details
 * for one bank ledger in the chart (an existing BANK account, or a new one under Bank Accounts); its book balance is the
 * ledger's. Statements (CSV, XLSX or XLS, checked as the import centre checks uploads) are previewed with the columns
 * read from their header, then imported into bank transactions: a statement overlapping an earlier one adds only what
 * is new, and an import can be undone while none of its transactions is reconciled (slice 5.2).
 */
@Injectable()
export class BankAccountsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly chart: ChartOfAccountsService,
    private readonly audit: AuditService,
  ) {}

  /** Each bank account with its ledger's book balance and its statements' last balance and transaction counts. */
  async list(companyId: string) {
    const accounts = await this.prisma.companyBankAccount.findMany({ where: { companyId }, orderBy: [{ isDefault: 'desc' }, { bankName: 'asc' }], include: accountInclude });
    if (!accounts.length) return [];
    const [balances, counts, latest] = await Promise.all([
      this.prisma.glEntry.groupBy({ by: ['accountId'], where: { companyId, accountId: { in: accounts.map((a) => a.glAccountId) } }, _sum: { debit: true, credit: true } }),
      this.prisma.bankTransaction.groupBy({ by: ['bankAccountId', 'status'], where: { companyId }, _count: { _all: true } }),
      // Each account's last transaction: one query, with an indexed lookup per account inside it.
      this.prisma.$queryRaw<{ bank_account_id: string; txn_date: Date; balance: Prisma.Decimal | null }[]>(Prisma.sql`
        SELECT a.id AS bank_account_id, t.txn_date, t.balance
        FROM unnest(${accounts.map((a) => a.id)}::uuid[]) AS a(id)
        CROSS JOIN LATERAL (
          SELECT txn_date, balance FROM bank_transactions
          WHERE company_id = ${companyId}::uuid AND bank_account_id = a.id
          ORDER BY txn_date DESC, seq DESC LIMIT 1
        ) t`),
    ]);
    const lastOf = new Map(latest.map((row) => [row.bank_account_id, row]));
    return accounts.map((a) => {
      const last = lastOf.get(a.id);
      const sums = balances.find((b) => b.accountId === a.glAccountId)?._sum;
      const count = (status: BankTransactionStatus) => counts.find((c) => c.bankAccountId === a.id && c.status === status)?._count._all ?? 0;
      return {
        ...a,
        bookBalance: new Prisma.Decimal(sums?.debit ?? 0).sub(sums?.credit ?? 0).toFixed(2),
        statement: {
          lastDate: last?.txn_date ?? null,
          lastBalance: last?.balance != null ? new Prisma.Decimal(last.balance).toFixed(2) : null,
          transactions: count(BankTransactionStatus.UNRECONCILED) + count(BankTransactionStatus.RECONCILED) + count(BankTransactionStatus.IGNORED),
          unreconciled: count(BankTransactionStatus.UNRECONCILED),
        },
      };
    });
  }

  /**
   * A bank account for a bank ledger: an existing BANK account in the chart not yet linked, or a new one under the
   * chart's Bank Accounts group (named after the bank and the account's last digits unless given).
   */
  async create(user: RequestUser, companyId: string, dto: BankAccountInput & { glAccountId?: string; ledgerName?: string; ledgerCode?: string }) {
    const details = this.details(dto);
    await this.assertShop(companyId, details.shopId);
    if (await this.prisma.companyBankAccount.findFirst({ where: { companyId, accountNumber: details.accountNumber }, select: { id: true } })) {
      throw new ConflictException(`Account number ${details.accountNumber} is already a bank account here`);
    }
    let glAccountId = dto.glAccountId;
    if (glAccountId) {
      const ledger = await this.prisma.glAccount.findFirst({ where: { id: glAccountId, companyId }, select: { name: true, accountType: true, isGroup: true, isActive: true, bankAccount: { select: { id: true } } } });
      if (!ledger) throw new NotFoundException('Ledger not found');
      if (ledger.accountType !== GlAccountType.BANK || ledger.isGroup || !ledger.isActive) throw new BadRequestException(`${ledger.name} is not an active bank ledger`);
      if (ledger.bankAccount) throw new ConflictException(`${ledger.name} already has a bank account`);
    } else {
      const group = await this.prisma.glAccount.findFirst({ where: { companyId, templateKey: 'bank_accounts', isGroup: true }, select: { id: true, code: true } });
      if (!group) throw new BadRequestException("Set up the books first: a bank account's ledger goes under the chart's Bank Accounts group");
      const ledger = await this.chart.create(user, companyId, {
        parentId: group.id,
        code: dto.ledgerCode?.trim() || (await this.nextCode(companyId, group)),
        name: dto.ledgerName?.trim() || `${details.bankName} ${details.accountNumber.slice(-4)}`,
        accountType: GlAccountType.BANK,
      });
      glAccountId = ledger.id;
    }
    const created = await this.prisma.$transaction(async (tx) => {
      const first = (await tx.companyBankAccount.count({ where: { companyId } })) === 0;
      const isDefault = first || Boolean(dto.isDefault);
      if (isDefault) await tx.companyBankAccount.updateMany({ where: { companyId, isDefault: true }, data: { isDefault: false } });
      return tx.companyBankAccount.create({ data: { companyId, glAccountId: glAccountId!, ...details, isDefault, createdById: user.id, updatedById: user.id }, include: accountInclude });
    });
    await this.audit.logTenant(user, { action: AuditAction.CREATE, entityType: 'BANK_ACCOUNT', entityId: created.id, newValues: { bankName: created.bankName, accountNumber: created.accountNumber, glAccountId: created.glAccountId } });
    return created;
  }

  async update(user: RequestUser, companyId: string, id: string, dto: Partial<BankAccountInput> & { isActive?: boolean }) {
    const existing = await this.account(companyId, id);
    const details = this.details({ ...existing, ...dto, bankName: dto.bankName ?? existing.bankName, accountNumber: dto.accountNumber ?? existing.accountNumber });
    await this.assertShop(companyId, details.shopId);
    if (details.accountNumber !== existing.accountNumber && (await this.prisma.companyBankAccount.findFirst({ where: { companyId, accountNumber: details.accountNumber, id: { not: id } }, select: { id: true } }))) {
      throw new ConflictException(`Account number ${details.accountNumber} is already a bank account here`);
    }
    if (dto.isActive === false && existing.isDefault) throw new BadRequestException('Make another bank account the default first');
    if (dto.isDefault === false && existing.isDefault) throw new BadRequestException('Make another bank account the default instead');
    const updated = await this.prisma.$transaction(async (tx) => {
      if (dto.isDefault) await tx.companyBankAccount.updateMany({ where: { companyId, isDefault: true, id: { not: id } }, data: { isDefault: false } });
      return tx.companyBankAccount.update({
        where: { id },
        data: { ...details, ...(dto.isDefault ? { isDefault: true } : {}), ...(dto.isActive === undefined ? {} : { isActive: dto.isActive }), updatedById: user.id },
        include: accountInclude,
      });
    });
    await this.audit.logTenant(user, { action: AuditAction.UPDATE, entityType: 'BANK_ACCOUNT', entityId: id, newValues: dto as Prisma.InputJsonObject });
    return updated;
  }

  /** A bank account's statement transactions, newest first, with what came in and went out. */
  async transactions(companyId: string, id: string, query: { from?: string; to?: string; status?: BankTransactionStatus; take?: number }) {
    await this.account(companyId, id);
    const where: Prisma.BankTransactionWhereInput = {
      companyId,
      bankAccountId: id,
      ...(query.status ? { status: query.status } : {}),
      ...(query.from || query.to ? { txnDate: { ...(query.from ? { gte: new Date(`${query.from.slice(0, 10)}T00:00:00.000Z`) } : {}), ...(query.to ? { lte: new Date(`${query.to.slice(0, 10)}T00:00:00.000Z`) } : {}) } } : {}),
    };
    const [rows, totals] = await Promise.all([
      // `seq` (a BigInt, only for ordering) would not serialize to JSON.
      this.prisma.bankTransaction.findMany({ where, omit: { seq: true }, orderBy: [{ txnDate: 'desc' }, { seq: 'desc' }], take: clampTake(query.take ?? 200) }),
      this.prisma.bankTransaction.aggregate({ where, _sum: { deposit: true, withdrawal: true }, _count: { _all: true } }),
    ]);
    return {
      rows,
      totals: { count: totals._count._all, deposits: new Prisma.Decimal(totals._sum.deposit ?? 0).toFixed(2), withdrawals: new Prisma.Decimal(totals._sum.withdrawal ?? 0).toFixed(2) },
    };
  }

  /** A bank account's statement imports, newest first. */
  async imports(companyId: string, id: string) {
    await this.account(companyId, id);
    return this.prisma.bankStatementImport.findMany({ where: { companyId, bankAccountId: id }, orderBy: { createdAt: 'desc' }, take: 100 });
  }

  /**
   * How a statement file would be read: its sheets, the header row found, the column each field is likely in, the
   * date order, a sample of rows, and what importing it with those settings would take.
   */
  async preview(companyId: string, id: string, file: StatementFile | undefined, opts: { sheet?: string } = {}) {
    await this.account(companyId, id);
    const { kind, sheets } = this.readFile(file);
    const sheet = this.pickSheet(sheets, opts.sheet);
    const headerRow = detectHeaderRow(sheet.rows);
    const headers = sheet.rows[headerRow - 1] ?? [];
    const mapping = suggestStatementMapping(headers);
    const dateOrder = detectDateOrder(mapping.date === undefined ? [] : sheet.rows.slice(headerRow, headerRow + 200).map((r) => r[mapping.date!] ?? ''));
    const readable = mapping.date !== undefined && (mapping.amount !== undefined || mapping.deposit !== undefined || mapping.withdrawal !== undefined);
    const trial = readable ? readStatementRows(sheet.rows, headerRow, mapping, dateOrder) : null;
    return {
      fileName: sanitizeFileName(file!.originalname),
      format: kind,
      sheets: sheets.map((s) => s.name),
      sheet: sheet.name,
      headerRow,
      headers,
      sample: sheet.rows.slice(headerRow, headerRow + SAMPLE_ROWS),
      rowCount: Math.max(0, sheet.rows.length - headerRow),
      suggestedMapping: mapping,
      dateOrder,
      trial: trial ? { transactions: trial.rows.length, skipped: trial.skipped, problems: trial.problems.slice(0, 20), ...this.range(trial.rows) } : null,
    };
  }

  /**
   * Imports a statement with the given columns: every row must read (else nothing is imported and the rows are named);
   * lines already imported (an overlapping statement) are counted, not added again.
   */
  async import(user: RequestUser, companyId: string, id: string, file: StatementFile | undefined, opts: StatementOptions) {
    const account = await this.account(companyId, id);
    if (!account.isActive) throw new BadRequestException('The bank account is inactive');
    const { kind, sheets } = this.readFile(file);
    const sheet = this.pickSheet(sheets, opts.sheet);
    const headers = sheet.rows[opts.headerRow - 1];
    if (!headers) throw new BadRequestException(`The sheet has no row ${opts.headerRow}`);
    this.assertMapping(opts.mapping, headers.length);
    const { rows, skipped, problems } = readStatementRows(sheet.rows, opts.headerRow, opts.mapping, opts.dateOrder);
    if (problems.length) {
      throw new BadRequestException({ message: `Nothing was imported: ${problems.length} row${problems.length === 1 ? '' : 's'} did not read. ${problems.slice(0, 3).join(' ')}`, errors: problems.slice(0, 50) });
    }
    if (!rows.length) throw new BadRequestException('No transactions were found with these columns');
    const keys = statementKeys(rows);
    const ordered = rows.map((row, i) => ({ row, key: keys[i] }));
    // Stored oldest first (a statement may run newest first), so the last line of a day is the day's closing line.
    if (rows.length > 1 && rows[0].date.getTime() > rows[rows.length - 1].date.getTime()) ordered.reverse();
    const created = await this.store(user, companyId, id, ordered, {
      fileName: sanitizeFileName(file!.originalname),
      fileHash: sha256(file!.buffer),
      format: kind,
      sheet: sheet.name,
      headerRow: opts.headerRow,
      mapping: opts.mapping as Prisma.InputJsonObject,
      dateOrder: opts.dateOrder,
      skipped,
    });
    return { import: created, imported: created.importedCount, duplicates: created.duplicateCount, skipped };
  }

  /**
   * Imports lines from a feed (a payment provider's account, #195) rather than a file: the same import record and
   * transactions as a file, each line kept once by its key. A run that brings nothing new records nothing. `rows`
   * are oldest first.
   */
  async importFeed(user: RequestUser, companyId: string, id: string, feed: { name: string; format: string; rows: KeyedStatementRow[] }) {
    const account = await this.account(companyId, id);
    if (!account.isActive) throw new BadRequestException('The bank account is inactive');
    const existing = await this.existingKeys(id, feed.rows.map((r) => r.key));
    if (feed.rows.every((r) => existing.has(r.key))) return { import: null, imported: 0, duplicates: feed.rows.length };
    const created = await this.store(user, companyId, id, feed.rows, {
      fileName: feed.name.slice(0, 255),
      fileHash: sha256(Buffer.from(feed.rows.map((r) => r.key).join('\n'))),
      format: feed.format,
      sheet: null,
      headerRow: 0,
      mapping: {},
      dateOrder: 'YMD',
      skipped: 0,
    });
    return { import: created, imported: created.importedCount, duplicates: created.duplicateCount };
  }

  private async existingKeys(bankAccountId: string, keys: string[]): Promise<Set<string>> {
    const rows = await this.prisma.bankTransaction.findMany({ where: { bankAccountId, dedupeKey: { in: keys } }, select: { dedupeKey: true } });
    return new Set(rows.map((t) => t.dedupeKey));
  }

  /** Records an import and its lines not imported before (an overlapping statement), oldest first, and audits it. */
  private async store(user: RequestUser, companyId: string, id: string, ordered: KeyedStatementRow[], source: StatementSource) {
    const existing = await this.existingKeys(id, ordered.map((r) => r.key));
    const fresh = ordered.filter((r) => !existing.has(r.key));
    const range = this.range(ordered.map((r) => r.row));
    const created = await this.prisma.$transaction(async (tx) => {
      const record = await tx.bankStatementImport.create({
        data: {
          companyId,
          bankAccountId: id,
          fileName: source.fileName,
          fileHash: source.fileHash,
          format: source.format,
          sheet: source.sheet,
          headerRow: source.headerRow,
          mapping: source.mapping,
          dateOrder: source.dateOrder,
          fromDate: range.from,
          toDate: range.to,
          rowCount: ordered.length,
          importedCount: fresh.length,
          duplicateCount: ordered.length - fresh.length,
          skippedCount: source.skipped,
          closingBalance: this.closingBalance(ordered.map((r) => r.row)),
          createdById: user.id,
        },
      });
      if (fresh.length) {
        await tx.bankTransaction.createMany({
          data: fresh.map(({ row, key }) => ({
            companyId,
            bankAccountId: id,
            importId: record.id,
            txnDate: row.date,
            valueDate: row.valueDate,
            description: row.description,
            reference: row.reference,
            deposit: row.deposit,
            withdrawal: row.withdrawal,
            balance: row.balance,
            dedupeKey: key,
            createdById: user.id,
          })),
          skipDuplicates: true,
        });
      }
      return record;
    });
    await this.audit.logTenant(user, {
      action: AuditAction.CREATE,
      entityType: 'BANK_STATEMENT_IMPORT',
      entityId: created.id,
      newValues: { bankAccountId: id, fileName: created.fileName, imported: created.importedCount, duplicates: created.duplicateCount },
    });
    return created;
  }

  /** Undoes an import: its transactions go, unless one is reconciled. */
  async undoImport(user: RequestUser, companyId: string, id: string, importId: string) {
    await this.account(companyId, id);
    const record = await this.prisma.bankStatementImport.findFirst({ where: { id: importId, bankAccountId: id, companyId }, select: { id: true, fileName: true } });
    if (!record) throw new NotFoundException('Statement import not found');
    if (await this.prisma.bankReconciliationMatch.count({ where: { bankTransaction: { importId } } })) {
      throw new ConflictException('Some of its lines are matched to postings; unmatch them before undoing the import');
    }
    const removed = await this.prisma.$transaction(async (tx) => {
      const { count } = await tx.bankTransaction.deleteMany({ where: { importId } });
      await tx.bankStatementImport.delete({ where: { id: importId } });
      return count;
    });
    await this.audit.logTenant(user, { action: AuditAction.DELETE, entityType: 'BANK_STATEMENT_IMPORT', entityId: importId, newValues: { fileName: record.fileName, removed } });
    return { removed };
  }

  // ---------------------------------------------------------------- helpers

  private async account(companyId: string, id: string) {
    const account = await this.prisma.companyBankAccount.findFirst({ where: { id, companyId } });
    if (!account) throw new NotFoundException('Bank account not found');
    return account;
  }

  /** The bank's details, tidied and checked: IFSC, SWIFT and account number in capitals without spaces. */
  private details(dto: BankAccountInput) {
    const bankName = dto.bankName?.trim();
    if (!bankName) throw new BadRequestException("Enter the bank's name");
    const accountNumber = (dto.accountNumber ?? '').replace(/[\s-]/g, '').toUpperCase();
    if (!ACCOUNT_NUMBER.test(accountNumber)) throw new BadRequestException('The account number is 6 to 20 letters or digits');
    const ifsc = blank(dto.ifsc)?.toUpperCase() ?? null;
    if (ifsc && !IFSC.test(ifsc)) throw new BadRequestException(`${ifsc} is not an IFSC (like HDFC0001234)`);
    const swift = blank(dto.swift)?.toUpperCase() ?? null;
    if (swift && !SWIFT.test(swift)) throw new BadRequestException(`${swift} is not a SWIFT code`);
    return { bankName, branch: blank(dto.branch), accountHolder: blank(dto.accountHolder), accountNumber, ifsc, swift, kind: dto.kind ?? BankAccountKind.CURRENT, shopId: dto.shopId ?? null };
  }

  private async assertShop(companyId: string, shopId: string | null) {
    if (shopId && !(await this.prisma.shop.findFirst({ where: { id: shopId, companyId }, select: { id: true } }))) throw new BadRequestException('Choose a shop of this company');
  }

  /** The next free numeric code under the group (its children's highest plus one, else the group's plus one). */
  private async nextCode(companyId: string, group: { id: string; code: string }): Promise<string> {
    const [children, all] = await Promise.all([
      this.prisma.glAccount.findMany({ where: { companyId, parentId: group.id }, select: { code: true } }),
      this.prisma.glAccount.findMany({ where: { companyId }, select: { code: true } }),
    ]);
    const used = new Set(all.map((a) => a.code));
    const numbers = children.map((c) => Number(c.code)).filter((n) => Number.isInteger(n));
    let next = numbers.length ? Math.max(...numbers) + 1 : Number.isInteger(Number(group.code)) ? Number(group.code) + 1 : 1;
    while (used.has(String(next))) next += 1;
    return String(next);
  }

  private readFile(file: StatementFile | undefined): { kind: string; sheets: ParsedSheet[] } {
    if (!file?.buffer?.length) throw new BadRequestException('Upload the statement file');
    try {
      const kind = detectKind(file.originalname, file.mimetype, file.buffer);
      return { kind, sheets: parseSpreadsheet(kind, file.buffer, MAX_STATEMENT_ROWS) };
    } catch (error) {
      if (error instanceof FileRejectedError) throw new BadRequestException({ code: error.code, message: error.message });
      throw error;
    }
  }

  /** The sheet asked for, else the first with rows. */
  private pickSheet(sheets: ParsedSheet[], name?: string): ParsedSheet {
    const sheet = name ? sheets.find((s) => s.name === name) : sheets.find((s) => s.rows.filter((r) => r.some((c) => c?.trim())).length >= 2);
    if (!sheet) throw new BadRequestException(name ? `The file has no sheet ${name}` : 'The file has no rows to read');
    return sheet;
  }

  private assertMapping(mapping: StatementMapping, columns: number) {
    const fields = Object.entries(mapping).filter(([, column]) => column !== undefined && column !== null) as [string, number][];
    for (const [field, column] of fields) {
      if (!(STATEMENT_FIELDS as readonly string[]).includes(field)) throw new BadRequestException(`${field} is not a statement column`);
      if (!Number.isInteger(column) || column < 0 || column >= columns) throw new BadRequestException(`The column for ${field} is not in the header`);
    }
    const columnsUsed = fields.map(([, column]) => column);
    if (new Set(columnsUsed).size !== columnsUsed.length) throw new BadRequestException('Each column can be read as one field only');
    if (mapping.date === undefined) throw new BadRequestException('Choose the date column');
    if (mapping.amount === undefined && mapping.deposit === undefined && mapping.withdrawal === undefined) throw new BadRequestException('Choose the deposit and withdrawal columns, or one amount column');
    if (mapping.amount !== undefined && (mapping.deposit !== undefined || mapping.withdrawal !== undefined)) throw new BadRequestException('Use one amount column, or deposit and withdrawal columns, not both');
  }

  private range(rows: { date: Date }[]): { from: Date | null; to: Date | null } {
    if (!rows.length) return { from: null, to: null };
    const times = rows.map((r) => r.date.getTime());
    return { from: new Date(Math.min(...times)), to: new Date(Math.max(...times)) };
  }

  /** The balance after the statement's latest line (statements run oldest first or newest first). */
  private closingBalance(rows: { date: Date; balance: Prisma.Decimal | null }[]): Prisma.Decimal | null {
    const withBalance = rows.filter((r) => r.balance);
    if (!withBalance.length) return null;
    const oldestFirst = withBalance[0].date.getTime() <= withBalance[withBalance.length - 1].date.getTime();
    return (oldestFirst ? withBalance[withBalance.length - 1] : withBalance[0]).balance;
  }
}
