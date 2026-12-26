import { ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { AuditAction, type Prisma, RoleName } from '@prisma/client';
import { cancelOpenInvitation, endCodeSignIns } from '../../common/auth/hidden-pay';
import { HrOffice, hrRefusal } from '../../common/auth/hr-office.service';
import { lockPlace } from '../../common/auth/pay-logins';
import { lockEmployee } from '../../common/auth/staff-phones';
import { TenantContext } from '../../common/tenant/tenant-context';
import type { RequestUser } from '../../common/types/request-user';
import { runSerializableTxWithRetry } from '../../common/utils/serializable-tx';
import { requireCompanyId } from '../../common/utils/shop-scope';
import { PrismaService } from '../../prisma/prisma.service';
import { AuditService } from '../audit/audit.service';
import { type OwedAction, recordHrChange, recordLoginEvent } from '../employees/hr-history';
import type { HidePayDto, HidePayResult, PayInBooksDto } from './dto/hide-pay.dto';
import { isInPaidDue } from './dues/due-stands';
import { payMonth } from './month-pay';
import { PayrollService } from './payroll.service';
import { assertOwnersRunsTake, keepPlaces } from './run/owners-finished';

/** Lines of the history that name the account when there was an entry. */
const IN_BOOKS = ['PAY_ADVANCE_GIVEN', 'PAY_OWED_PAID_BACK'] as const satisfies readonly OwedAction[];

/**
 * The Owner hides a person's pay and shows it again. A hidden person is in no run but the Owner's own, so the mark takes them out of
 * the drafts of HR and waits for a run that is already past the draft.
 */
@Injectable()
export class HiddenPayService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly payroll: PayrollService,
    private readonly office: HrOffice,
    private readonly audit: AuditService,
  ) {}

  /** Hiding the pay does not take it out of the entries that stand. */
  async inBooks(user: RequestUser, employeeId: string): Promise<PayInBooksDto> {
    if (user.role !== RoleName.OWNER) throw hrRefusal('OWNER_ONLY', "Only the Owner hides somebody's pay or shows it again.");
    const companyId = requireCompanyId(user);
    const [payslip, payment, owed, told, person, sentBack] = await Promise.all([
      this.prisma.payslip.findFirst({ where: { companyId, employeeId, lines: { some: {} }, run: { bookedOn: { not: null } } }, select: { id: true } }),
      this.prisma.hrPayment.findFirst({ where: { companyId, employeeId, booksAccountId: { not: null } }, select: { id: true } }),
      this.prisma.hrOwed.findFirst({ where: { companyId, employeeId, OR: [{ booksAccountId: { not: null } }, { payments: { some: { booksAccountId: { not: null } } } }] }, select: { id: true } }),
      // A run that goes back takes its debts with it, also one that was paid back once. The history keeps that there was an entry.
      this.prisma.hrHistory.findFirst({ where: { companyId, employeeId, action: { in: [...IN_BOOKS] }, changes: { array_contains: [{ field: 'account' }] } }, select: { id: true } }),
      this.prisma.employee.findFirst({ where: { companyId, id: employeeId }, select: { joiningDate: true } }),
      this.prisma.payrollRun.findMany({ where: { companyId, entryNo: { gt: 0 } }, select: { periodYear: true, periodMonth: true } }),
    ]);
    // The entry of a run that was sent back stays there, and nobody knows any more who was in it: rather said once too often than never.
    const mayHaveBeenIn = sentBack.some(({ periodYear, periodMonth }) => !person?.joiningDate || payMonth(periodYear, periodMonth).end >= person.joiningDate);
    return { inBooks: payslip !== null || payment !== null || owed !== null || told !== null || mayHaveBeenIn || (await isInPaidDue(this.prisma, companyId, employeeId)) };
  }

  async set(user: RequestUser, employeeId: string, { hidden, reason }: HidePayDto): Promise<HidePayResult> {
    if (user.role !== RoleName.OWNER) throw hrRefusal('OWNER_ONLY', "Only the Owner hides somebody's pay or shows it again.");
    const companyId = requireCompanyId(user);
    // Showing works with the switch off too: what is hidden stays hidden until the Owner says otherwise.
    if (hidden && !(await this.office.isOnIn(companyId))) throw new ForbiddenException({ message: 'The HR role is not switched on for your company yet.', code: 'HR_NOT_AVAILABLE' });

    // A person's sign-ins belong to no company, so they are ended with system access. Everything else names the company.
    return TenantContext.runWithSystemAccess(async () => {
      const { changed, ...result } = await runSerializableTxWithRetry(this.prisma, (tx) => this.write(tx, user, companyId, employeeId, hidden, reason));
      if (changed) {
        await this.audit.logRequired({
          companyId, userId: user.id, action: AuditAction.UPDATE, entityType: 'EMPLOYEE', entityId: employeeId, newValues: { event: hidden ? 'PAY_HIDDEN' : 'PAY_SHOWN' },
        });
      }
      // Again, now that everybody sees the mark: an invitation or code made in the same moment was not visible above. Asked
      // to hide a second time this is done too, in case it failed; what the Owner opened since then stays open.
      const late = hidden && (await this.prisma.$transaction((tx) => (changed ? this.closeWaysIn(tx, user, companyId, employeeId) : this.cancelInvitation(tx, user, companyId, employeeId))));
      return { ...result, invitationCancelled: result.invitationCancelled || late };
    });
  }

  private async write(tx: Prisma.TransactionClient, user: RequestUser, companyId: string, employeeId: string, hidden: boolean, reason?: string) {
    const employee = await lockEmployee(tx, companyId, employeeId);
    if (!employee) throw new NotFoundException('Employee not found');
    const unchanged = { changed: false, payHidden: hidden, removedFromDrafts: [], invitationCancelled: false };
    // The first date stays: it says which totals still held this pay.
    if ((employee.payHiddenAt !== null) === hidden) return unchanged;

    if (hidden) await assertOwnersRunsTake(tx, companyId, employeeId);
    else await keepPlaces(tx, companyId, employeeId);
    const removedFromDrafts = hidden ? await this.payroll.takeOutOfDrafts(tx, user, companyId, employeeId) : [];
    await tx.employee.update({ where: { id: employeeId }, data: { payHiddenAt: hidden ? await this.payroll.hiddenSince(tx, companyId) : null, updatedById: user.id } });
    await recordHrChange(tx, user, { action: hidden ? 'PAY_HIDDEN' : 'PAY_SHOWN', employeeId, changes: [], reason });
    const invitationCancelled = hidden && (await this.closeWaysIn(tx, user, companyId, employeeId));
    return { changed: true, payHidden: hidden, removedFromDrafts, invitationCancelled };
  }

  private async closeWaysIn(tx: Prisma.TransactionClient, user: RequestUser, companyId: string, employeeId: string): Promise<boolean> {
    const employee = await lockEmployee(tx, companyId, employeeId);
    // A change to the login that is under way comes first, and the next one sees the mark.
    if (employee?.userId) await lockPlace(tx, companyId, employee.userId);
    await endCodeSignIns(tx, companyId, employeeId, employee?.userId ?? null);
    return this.cancelInvitation(tx, user, companyId, employeeId, true);
  }

  private async cancelInvitation(tx: Prisma.TransactionClient, user: RequestUser, companyId: string, employeeId: string, ownToo = false): Promise<boolean> {
    const cancelled = await cancelOpenInvitation(tx, companyId, employeeId, ownToo ? undefined : user.id);
    if (cancelled) await recordLoginEvent(tx, { companyId, actorId: user.id, employeeId, action: 'LOGIN_INVITATION_CANCELLED' });
    return cancelled;
  }
}
