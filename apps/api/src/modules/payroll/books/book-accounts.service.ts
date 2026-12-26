import { ConflictException, Inject, Injectable, NotFoundException } from '@nestjs/common';
import { type Prisma, RoleName } from '@prisma/client';
import { hrRefusal } from '../../../common/auth/hr-office.service';
import { holdsPermission } from '../../../common/auth/permission-catalog';
import { type BooksAccount, type Chosen, type MoneyAccounts, PAYROLL_LINES, PAYROLL_PORT, type PayrollLine, type PayrollPort, type RowGroup } from '../../../common/ledger-port/payroll-port';
import type { RequestUser } from '../../../common/types/request-user';
import { requireCompanyId } from '../../../common/utils/shop-scope';
import { PrismaService } from '../../../prisma/prisma.service';
import { AuditService } from '../../audit/audit.service';
import { refused } from '../../hr-setup/refusals';
import { formatDay } from '../pay-lines';
import { changeSetup } from '../setup/change-setup';
import type { BookAccountsDto, MoneyAccountsDto, SetBookAccountDto } from './books.dto';
import { loadChosen } from './slips.loader';

type Tx = Prisma.TransactionClient;
/** What is paid later, so that a payment finds it where the approval put it. */
const KEPT: readonly RowGroup[] = ['OWED', 'ADVANCE'];
const EMPTY: Record<RowGroup, BooksAccount[]> = { COST: [], OWED: [], DEDUCTION: [], ADVANCE: [] };

/** Which account in the books each kind of line and each pay part goes to. */
@Injectable()
export class BookAccountsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    @Inject(PAYROLL_PORT) private readonly port: PayrollPort,
  ) {}

  async get(user: RequestUser): Promise<BookAccountsDto> {
    const companyId = requireCompanyId(user);
    // Before the rest: when somebody changes something between the two reads, the page has an old version and must reload.
    const payroll = await this.prisma.hrPayroll.findUnique({ where: { companyId }, select: { version: true, firstMonth: true } });
    const books = await this.port.books(this.prisma, companyId);
    const version = payroll?.version ?? 0;
    if (!books) return { inUse: false, startsOn: null, version, rows: [], choices: EMPTY };
    const { rows, choices } = await this.port.accountRows(this.prisma, companyId, await loadChosen(this.prisma, companyId, { onlyInUse: true }));
    const canManage = holdsPermission(user.permissions ?? [], 'payroll:manage') && !user.supportSessionId;
    const mayChangeKept = user.role === RoleName.OWNER || !(payroll?.firstMonth || (await this.isInUse(this.prisma, companyId)));
    return { inUse: true, startsOn: formatDay(books.startsOn), version, rows: rows.map((row) => ({ ...row, mayChange: canManage && (mayChangeKept || !KEPT.includes(row.group)) })), choices };
  }

  async set(user: RequestUser, row: string, { accountId, version }: SetBookAccountDto): Promise<BookAccountsDto> {
    await changeSetup({ prisma: this.prisma, audit: this.audit }, user, version, async (tx, { companyId, payroll }) => {
      if (!(await this.port.books(tx, companyId))) throw new ConflictException({ message: 'The books are not in use yet.', code: 'BOOKS_NOT_ACTIVE' });
      const chosen = await loadChosen(tx, companyId);
      const { rows, choices } = await this.port.accountRows(tx, companyId, chosen);
      const now = rows.find((one) => one.row === row);
      if (!now) throw new NotFoundException('This was not found. Load the page again.');
      const isKept = KEPT.includes(now.group);
      const inUse = isKept && (await this.isInUse(tx, companyId));
      // Before anything else, and with one sentence for both: entries of people whose pay is hidden can stand after the start was taken back.
      if (isKept && (payroll?.firstMonth || inUse) && user.role !== RoleName.OWNER) throw hrRefusal('OWNER_ONLY', 'Once payroll was started only the Owner changes the accounts for what is owed.');
      if (accountId && !choices[now.group].some(({ id }) => id === accountId)) throw refused('accountId', 'Choose an account from the list.');
      const [before, isLine] = [chosenFor(chosen, row), isPayrollLine(row)];
      if (before === accountId) return null;
      if (inUse && now.canPost) {
        throw new ConflictException({ message: 'Entries stand on this account, and payments must find them there. Your accountant can say what to do.', code: 'ACCOUNT_IN_USE' });
      }
      const { [row as PayrollLine]: _gone, ...others } = chosen.lines;
      const lines = accountId ? { ...others, [row]: accountId } : others;
      if (!isLine) await tx.salaryComponent.update({ where: { id: row }, data: { accountId }, select: { id: true } });
      const after = await this.port.accountRows(tx, companyId, await this.with(chosen, row, accountId));
      const nameNow = after.rows.find((one) => one.row === row)?.account?.name;
      return { action: 'PAY_ACCOUNT_SET', changes: [{ field: 'line', to: now.name }, { field: 'account', from: now.account?.name, to: nameNow }], ...(isLine && { row: { lineAccounts: lines } }) };
    });
    return this.get(user);
  }

  async moneyAccounts(user: RequestUser): Promise<MoneyAccountsDto> {
    const companyId = requireCompanyId(user);
    const books = await this.port.books(this.prisma, companyId);
    const none: MoneyAccounts = { accounts: [], suggested: {} };
    return { inUse: books !== null, startsOn: books && formatDay(books.startsOn), ...(books ? await this.port.moneyAccounts(this.prisma, companyId) : none) };
  }

  private with(chosen: Chosen, row: string, accountId: string | null): Chosen {
    if (!isPayrollLine(row)) return { ...chosen, parts: { ...chosen.parts, [row]: { ...chosen.parts[row], accountId } } };
    const { [row]: _gone, ...lines } = chosen.lines;
    return { ...chosen, lines: accountId ? { ...lines, [row]: accountId } : lines };
  }

  /** Whether anything that is paid later stands in the books, whoever it is about. */
  private async isInUse(tx: Tx, companyId: string): Promise<boolean> {
    const [run, payment, owed, paidBack, due] = [
      await tx.payrollRun.findFirst({ where: { companyId, bookedOn: { not: null } }, select: { id: true } }),
      await tx.hrPayment.findFirst({ where: { companyId, booksAccountId: { not: null } }, select: { id: true } }),
      await tx.hrOwed.findFirst({ where: { companyId, booksAccountId: { not: null } }, select: { id: true } }),
      await tx.hrOwedPayment.findFirst({ where: { companyId, booksAccountId: { not: null } }, select: { id: true } }),
      await tx.hrDuePayment.findFirst({ where: { companyId, booksAccountId: { not: null }, takenBackAt: null }, select: { id: true } }),
    ];
    return !!(run ?? payment ?? owed ?? paidBack ?? due);
  }
}

const isPayrollLine = (row: string): row is PayrollLine => (PAYROLL_LINES as readonly string[]).includes(row);
const chosenFor = ({ lines, parts }: Chosen, row: string): string | null => (isPayrollLine(row) ? lines[row] : parts[row]?.accountId) ?? null;
