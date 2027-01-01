import { BadRequestException, ConflictException, Injectable } from '@nestjs/common';
import { AccountingBooksStatus, GlPartyType, PaymentAllocationDocType, Prisma } from '@prisma/client';
import { holdsPermission } from '../../../common/auth/permission-catalog';
import type { RequestUser } from '../../../common/types/request-user';
import { buildSchedule, finalDueDate } from './payment-terms-rules';

const ZERO = new Prisma.Decimal(0);

type Db = Pick<Prisma.TransactionClient, 'shop' | 'accountingSettings' | 'partyFinanceProfile' | 'paymentTermsTemplate'>;

/** A document whose payment terms are worked out. */
type TermsInput = {
  shopId: string;
  partyType: GlPartyType;
  partyId: string;
  documentDate: Date;
  total: Prisma.Decimal.Value;
  /** The terms named on the document; else its party's, else the company's. */
  templateId?: string | null;
};

/**
 * What sales and purchase documents need from accounting when they are made,
 * with no dependencies of its own: the payment schedule their terms give them,
 * and (for invoices) the customer's credit limit.
 */
@Injectable()
export class DocumentTermsService {
  /**
   * The payment terms a document can name, for those who make invoices and bills without reading the books. None until
   * the books are set up, as a document could not name one then.
   */
  async inUse(db: Pick<Db, 'accountingSettings' | 'paymentTermsTemplate'>, companyId: string): Promise<{ terms: { id: string; name: string }[] }> {
    const settings = await db.accountingSettings.findUnique({ where: { companyId }, select: { companyId: true } });
    if (!settings) return { terms: [] };
    return { terms: await db.paymentTermsTemplate.findMany({ where: { companyId, isActive: true }, select: { id: true, name: true }, orderBy: { name: 'asc' } }) };
  }

  /** When a document would be due by its terms, with nothing written; null when no terms apply. */
  async dueDateOf(db: Db, input: TermsInput): Promise<Date | null> {
    const schedule = await this.scheduleOf(db, input);
    return schedule ? finalDueDate(schedule.rows) : null;
  }

  /**
   * Gives a new invoice or supplier bill its payment schedule from the terms
   * named on it, else its party's default terms, else the company default.
   * Returns the document's due date (the last row's), or null when no terms
   * apply (books not set up, or no terms anywhere).
   */
  async applySchedule(
    tx: Prisma.TransactionClient,
    input: TermsInput & { documentType: PaymentAllocationDocType; documentId: string },
  ): Promise<Date | null> {
    const schedule = await this.scheduleOf(tx, input);
    if (!schedule) return null;
    await tx.paymentSchedule.createMany({
      data: schedule.rows.map((row) => ({
        companyId: schedule.companyId,
        documentType: input.documentType,
        documentId: input.documentId,
        templateId: schedule.templateId,
        lineNo: row.lineNo,
        description: row.description,
        dueDate: row.dueDate,
        portionPercent: row.portionPercent,
        amount: row.amount,
      })),
    });
    return finalDueDate(schedule.rows);
  }

  /** The instalments a document's terms give it, or null when no terms apply. */
  private async scheduleOf(tx: Db, input: TermsInput) {
    const shop = await tx.shop.findUnique({ where: { id: input.shopId }, select: { companyId: true } });
    const companyId = shop?.companyId;
    const settings = companyId ? await tx.accountingSettings.findUnique({ where: { companyId } }) : null;
    if (!companyId || !settings) {
      if (input.templateId) throw new BadRequestException('Payment terms need the books to be set up');
      return null;
    }
    let templateId = input.templateId ?? null;
    if (!templateId) {
      const profile = await tx.partyFinanceProfile.findUnique({
        where: { companyId_partyType_partyId: { companyId, partyType: input.partyType, partyId: input.partyId } },
        select: { paymentTermsTemplateId: true },
      });
      templateId = profile?.paymentTermsTemplateId ?? (input.partyType === GlPartyType.CUSTOMER ? settings.defaultCustomerTermsId : settings.defaultSupplierTermsId);
    }
    if (!templateId) return null;
    const template = await tx.paymentTermsTemplate.findFirst({ where: { id: templateId, companyId }, include: { items: true } });
    if (!template) throw new BadRequestException('Payment terms not found');
    if (!template.isActive) {
      if (input.templateId) throw new BadRequestException(`The payment terms "${template.name}" are no longer in use`);
      return null;
    }
    return { companyId, templateId: template.id, rows: buildSchedule(template.items, input.documentDate, input.total) };
  }

  /**
   * Once the books are active, refuses an invoice that would take the customer
   * past their credit limit: what they owe (open invoices, less unapplied credit
   * notes and unallocated advances) plus this invoice. Someone holding
   * accounting:approve may override it.
   */
  async assertWithinCreditLimit(
    tx: Prisma.TransactionClient,
    input: { shopId: string; customerId: string; amount: Prisma.Decimal.Value; override?: boolean; user: RequestUser },
  ): Promise<{ overridden: boolean }> {
    const shop = await tx.shop.findUnique({ where: { id: input.shopId }, select: { companyId: true } });
    const companyId = shop?.companyId;
    if (!companyId) return { overridden: false };
    const settings = await tx.accountingSettings.findUnique({ where: { companyId }, select: { status: true } });
    if (settings?.status !== AccountingBooksStatus.ACTIVE) return { overridden: false };
    const customer = await tx.customer.findUnique({ where: { id: input.customerId }, select: { customerName: true, creditLimit: true } });
    if (!customer?.creditLimit) return { overridden: false };

    const owed = await this.customerBalance(tx, companyId, input.customerId);
    const after = owed.add(input.amount);
    if (after.lte(customer.creditLimit)) return { overridden: false };
    if (input.override) {
      if (!holdsPermission(input.user.permissions ?? [], 'accounting:approve')) throw new ConflictException('Only a credit controller (the accounting:approve permission) can go over a credit limit');
      return { overridden: true };
    }
    throw new ConflictException(
      `This invoice takes ${customer.customerName} to ${after.toFixed(2)} owed, over their credit limit of ${customer.creditLimit.toFixed(2)}`,
    );
  }

  /** What a customer owes now: open invoices, less credit notes not yet applied and payment-entry money not yet allocated. */
  async customerBalance(tx: Prisma.TransactionClient, companyId: string, customerId: string): Promise<Prisma.Decimal> {
    const [row] = await tx.$queryRaw<{ invoices: Prisma.Decimal | null; credits: Prisma.Decimal | null; advances: Prisma.Decimal | null }[]>(Prisma.sql`
      SELECT
        (SELECT sum(round(i.total_value * coalesce(i.fx_rate_used, 1), 2) - round((i.paid_value + i.credited_value) * coalesce(i.fx_rate_used, 1), 2)) FROM invoice_header i JOIN shops s ON s.id = i.shop_id
          WHERE s.company_id = ${companyId}::uuid AND i.customer_id = ${customerId}::uuid AND i.status::text NOT IN ('DRAFT', 'VOID')) AS invoices,
        (SELECT sum(cn.amount - cn.applied_amount) FROM credit_notes cn JOIN shops s ON s.id = cn.shop_id
          WHERE s.company_id = ${companyId}::uuid AND cn.customer_id = ${customerId}::uuid AND cn.status::text <> 'VOID') AS credits,
        (SELECT sum(pe.amount - coalesce((SELECT sum(a.amount) FROM payment_entry_allocations a WHERE a.payment_entry_id = pe.id), 0))
          FROM payment_entries pe WHERE pe.company_id = ${companyId}::uuid AND pe.party_id = ${customerId}::uuid
            AND pe.payment_type::text = 'RECEIVE' AND pe.status::text = 'SUBMITTED') AS advances`);
    return new Prisma.Decimal(row?.invoices ?? ZERO).sub(row?.credits ?? ZERO).sub(row?.advances ?? ZERO);
  }
}
