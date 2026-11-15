import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { AuditAction, ChequeDateStyle, ChequePaper, GlPartyType, PaymentEntryStatus, PaymentEntryType, Prisma } from '@prisma/client';
import { renderHtmlToPdfBuffer } from '../../../common/pdf/html-to-pdf.service';
import type { RequestUser } from '../../../common/types/request-user';
import { PrismaService } from '../../../prisma/prisma.service';
import { AuditService } from '../../audit/audit.service';
import { type ChequeData, type ChequeLayout, type ChequeTemplateView, CTS_2010_LAYOUT, renderChequeHtml } from './cheque-print';

const D = (v: Prisma.Decimal.Value | null | undefined) => new Prisma.Decimal(v ?? 0);
const iso = (d: Date) => d.toISOString().slice(0, 10);

export type ChequeTemplateInput = {
  name: string;
  bankAccountId?: string | null;
  paper?: ChequePaper;
  widthMm?: number;
  heightMm?: number;
  offsetXMm?: number;
  offsetYMm?: number;
  fontSizePt?: number;
  dateStyle?: ChequeDateStyle;
  acPayee?: boolean;
  printAccountNumber?: boolean;
  signatoryText?: string | null;
  layout?: ChequeLayout;
};

export type PrintChequeInput = {
  source?: { type: 'SUPPLIER_PAYMENT' | 'PAYMENT_ENTRY'; id: string };
  payee?: string;
  amount?: number;
  date?: string;
};

const templateInclude = { bankAccount: { select: { id: true, bankName: true, accountNumber: true } } } as const;
type TemplateRow = Prisma.ChequePrintTemplateGetPayload<{ include: typeof templateInclude }>;

const FIELDS: (keyof ChequeLayout)[] = ['date', 'payee', 'amountWords', 'amountFigures', 'accountNumber', 'signatory', 'acPayee'];
const FIELD_LABEL: Record<keyof ChequeLayout, string> = {
  date: 'date',
  payee: 'payee',
  amountWords: 'amount in words',
  amountFigures: 'amount in figures',
  accountNumber: 'account number',
  signatory: 'signatory',
  acPayee: 'A/C payee crossing',
};

/**
 * Cheque printing (accounting roadmap slice 5.2c): templates saying where a bank's cheque leaf takes each field, and
 * cheques printed as PDFs sized to the leaf, for a supplier payment, a payment entry, or a payee and amount given.
 * Every print is in the audit log.
 */
@Injectable()
export class ChequePrintService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  async templates(companyId: string) {
    const rows = await this.prisma.chequePrintTemplate.findMany({ where: { companyId }, orderBy: { name: 'asc' }, include: templateInclude });
    return rows.map((t) => this.describe(t));
  }

  async createTemplate(user: RequestUser, companyId: string, dto: ChequeTemplateInput) {
    const data = await this.validated(companyId, dto);
    const row = await this.prisma.chequePrintTemplate.create({ data: { companyId, ...data, createdById: user.id } });
    await this.audit.logTenant(user, { action: AuditAction.CREATE, entityType: 'CHEQUE_TEMPLATE', entityId: row.id, newValues: { name: row.name } });
    return this.template(companyId, row.id);
  }

  async updateTemplate(user: RequestUser, companyId: string, id: string, dto: Partial<ChequeTemplateInput>) {
    const current = await this.prisma.chequePrintTemplate.findFirst({ where: { id, companyId } });
    if (!current) throw new NotFoundException('Cheque template not found');
    const view = this.view(current);
    const data = await this.validated(companyId, {
      name: dto.name ?? current.name,
      bankAccountId: dto.bankAccountId !== undefined ? dto.bankAccountId : current.bankAccountId,
      paper: dto.paper ?? view.paper,
      widthMm: dto.widthMm ?? view.widthMm,
      heightMm: dto.heightMm ?? view.heightMm,
      offsetXMm: dto.offsetXMm ?? view.offsetXMm,
      offsetYMm: dto.offsetYMm ?? view.offsetYMm,
      fontSizePt: dto.fontSizePt ?? view.fontSizePt,
      dateStyle: dto.dateStyle ?? view.dateStyle,
      acPayee: dto.acPayee ?? view.acPayee,
      printAccountNumber: dto.printAccountNumber ?? view.printAccountNumber,
      signatoryText: dto.signatoryText !== undefined ? dto.signatoryText : view.signatoryText,
      layout: dto.layout ?? view.layout,
    });
    await this.prisma.chequePrintTemplate.update({ where: { id }, data });
    await this.audit.logTenant(user, { action: AuditAction.UPDATE, entityType: 'CHEQUE_TEMPLATE', entityId: id, newValues: { name: data.name } });
    return this.template(companyId, id);
  }

  async removeTemplate(user: RequestUser, companyId: string, id: string) {
    const current = await this.prisma.chequePrintTemplate.findFirst({ where: { id, companyId }, select: { id: true, name: true } });
    if (!current) throw new NotFoundException('Cheque template not found');
    await this.prisma.chequePrintTemplate.delete({ where: { id } });
    await this.audit.logTenant(user, { action: AuditAction.DELETE, entityType: 'CHEQUE_TEMPLATE', entityId: id, oldValues: { name: current.name } });
    return { deleted: true };
  }

  /** The cheque as a PDF: for a supplier payment or payment entry (its payee, amount and date), or for what is given. */
  async print(user: RequestUser, companyId: string, templateId: string, dto: PrintChequeInput) {
    const template = await this.prisma.chequePrintTemplate.findFirst({ where: { id: templateId, companyId }, include: templateInclude });
    if (!template) throw new NotFoundException('Cheque template not found');
    const data: ChequeData = { ...(await this.chequeData(companyId, dto)), accountNumber: template.bankAccount?.accountNumber ?? null };
    const buffer = await renderHtmlToPdfBuffer(renderChequeHtml(this.view(template), data), { pageSize: 'css' });
    await this.audit.logTenant(user, {
      action: AuditAction.EXPORT,
      entityType: 'CHEQUE',
      entityId: dto.source?.id ?? templateId,
      newValues: { template: template.name, payee: data.payee, amount: data.amount, date: data.date, ...(dto.source ? { source: dto.source.type } : {}) },
    });
    const slug = data.payee.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40) || 'payee';
    return { buffer, filename: `cheque-${slug}-${data.date}.pdf` };
  }

  // ---------------------------------------------------------------- helpers

  private async chequeData(companyId: string, dto: PrintChequeInput): Promise<ChequeData> {
    let base: ChequeData;
    if (dto.source?.type === 'SUPPLIER_PAYMENT') {
      const p = await this.prisma.supplierPayment.findFirst({
        where: { id: dto.source.id, shop: { companyId } },
        select: { amount: true, paymentDate: true, reversedAt: true, supplierBill: { select: { supplier: { select: { supplierName: true } } } } },
      });
      if (!p) throw new NotFoundException('Supplier payment not found');
      if (p.reversedAt) throw new BadRequestException('The payment is reversed');
      base = { payee: p.supplierBill.supplier.supplierName, amount: D(p.amount).toFixed(2), date: iso(p.paymentDate) };
    } else if (dto.source?.type === 'PAYMENT_ENTRY') {
      const e = await this.prisma.paymentEntry.findFirst({
        where: { id: dto.source.id, companyId },
        select: { paymentType: true, status: true, partyType: true, partyId: true, amount: true, tdsAmount: true, postingDate: true },
      });
      if (!e) throw new NotFoundException('Payment entry not found');
      if (e.paymentType !== PaymentEntryType.PAY) throw new BadRequestException('Cheques are printed for payments made, not received');
      if (e.status !== PaymentEntryStatus.SUBMITTED) throw new BadRequestException('Only a posted payment entry can have its cheque printed');
      const party =
        e.partyType === GlPartyType.SUPPLIER
          ? (await this.prisma.supplier.findFirst({ where: { id: e.partyId }, select: { supplierName: true } }))?.supplierName
          : (await this.prisma.customer.findFirst({ where: { id: e.partyId }, select: { customerName: true } }))?.customerName;
      // The bank pays the amount less any TDS deducted on it.
      base = { payee: party ?? '', amount: D(e.amount).sub(D(e.tdsAmount)).toFixed(2), date: iso(e.postingDate) };
    } else {
      if (!dto.payee?.trim() || dto.amount === undefined || !dto.date) throw new BadRequestException('Give the payee, the amount and the date');
      base = { payee: dto.payee.trim(), amount: D(dto.amount).toFixed(2), date: dto.date.slice(0, 10) };
    }
    if (dto.source && dto.amount !== undefined && !D(dto.amount).eq(base.amount)) throw new BadRequestException(`The cheque is for the payment's ${base.amount}`);
    if (!D(base.amount).gt(0)) throw new BadRequestException('The cheque must be for more than nothing');
    const payee = dto.payee?.trim() || base.payee;
    if (!payee) throw new BadRequestException('Give the payee');
    return { payee, amount: base.amount, date: dto.date?.slice(0, 10) || base.date };
  }

  private async template(companyId: string, id: string) {
    const row = await this.prisma.chequePrintTemplate.findFirst({ where: { id, companyId }, include: templateInclude });
    if (!row) throw new NotFoundException('Cheque template not found');
    return this.describe(row);
  }

  private view(t: Omit<TemplateRow, 'bankAccount'>): ChequeTemplateView {
    return {
      paper: t.paper,
      widthMm: Number(t.widthMm),
      heightMm: Number(t.heightMm),
      offsetXMm: Number(t.offsetXMm),
      offsetYMm: Number(t.offsetYMm),
      fontSizePt: t.fontSizePt,
      dateStyle: t.dateStyle,
      acPayee: t.acPayee,
      printAccountNumber: t.printAccountNumber,
      signatoryText: t.signatoryText,
      layout: { ...CTS_2010_LAYOUT, ...(t.layout as Partial<ChequeLayout>) },
    };
  }

  private describe(t: TemplateRow) {
    return { id: t.id, name: t.name, bankAccountId: t.bankAccountId, bankAccount: t.bankAccount, ...this.view(t), createdAt: t.createdAt, updatedAt: t.updatedAt };
  }

  private async validated(companyId: string, dto: ChequeTemplateInput) {
    const widthMm = dto.widthMm ?? 202;
    const heightMm = dto.heightMm ?? 92;
    const layout = dto.layout ?? CTS_2010_LAYOUT;
    for (const field of FIELDS) {
      const p = layout[field];
      if (!p || p.x > widthMm || p.y > heightMm) throw new BadRequestException(`The ${FIELD_LABEL[field]} falls outside the cheque`);
    }
    if (dto.bankAccountId && !(await this.prisma.companyBankAccount.findFirst({ where: { id: dto.bankAccountId, companyId }, select: { id: true } }))) {
      throw new NotFoundException('Bank account not found');
    }
    return {
      name: dto.name.trim(),
      bankAccountId: dto.bankAccountId ?? null,
      paper: dto.paper ?? ChequePaper.CHEQUE,
      widthMm: new Prisma.Decimal(widthMm),
      heightMm: new Prisma.Decimal(heightMm),
      offsetXMm: new Prisma.Decimal(dto.offsetXMm ?? 0),
      offsetYMm: new Prisma.Decimal(dto.offsetYMm ?? 0),
      fontSizePt: dto.fontSizePt ?? 11,
      dateStyle: dto.dateStyle ?? ChequeDateStyle.BOXES,
      acPayee: dto.acPayee ?? true,
      printAccountNumber: dto.printAccountNumber ?? false,
      signatoryText: dto.signatoryText?.trim() || null,
      layout: layout as unknown as Prisma.InputJsonValue,
    };
  }
}
