import { BadRequestException, ConflictException, Injectable } from '@nestjs/common';
import { CrmStatusKind, Prisma } from '@prisma/client';
import { phoneKey } from '../../../common/matching/name-matching';
import type { RequestUser } from '../../../common/types/request-user';
import { isValidGstin } from '../../../common/utils/gstin';
import { PrismaService } from '../../../prisma/prisma.service';
import { CustomersService } from '../../customers/customers.service';
import { SalesQuotationsService } from '../../sales-quotations/sales-quotations.service';
import { applyFact, addEvent, lockLead } from '../leads/lead-store';
import { LeadsService } from '../leads/leads.service';
import type { ConvertLeadDto, LeadQuotationDto } from './convert.dto';

/**
 * A lead becomes a customer, and gets a quotation. Both are written by their own services; the CRM adds only the
 * link. That is why the Sales role may do it with crm_lead:convert and crm_lead:quote and without shop:write.
 */
@Injectable()
export class ConvertService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly leads: LeadsService,
    private readonly customers: CustomersService,
    private readonly quotations: SalesQuotationsService,
  ) {}

  /** Customers of the lead's shop with the same phone, email or GSTIN. Nothing of another shop, not even that there is one. */
  async matches(user: RequestUser, id: string, gstin?: string) {
    const { row } = await this.leads.visible(user, id);
    if (!row.shopId) return [];
    const phone = phoneKey(row.contact.phone);
    const email = row.contact.email?.toLowerCase() ?? '';
    const tax = (gstin ?? row.contact.organisation?.gstin ?? '').trim().toUpperCase();
    const found = await this.prisma.$queryRaw<{ id: string }[]>(Prisma.sql`
      SELECT id FROM customers
      WHERE shop_id = ${row.shopId}::uuid AND customer_code <> 'WALK-IN' AND (
        (${phone.length === 10} AND right(regexp_replace(coalesce(phone, ''), '\\D', '', 'g'), 10) = ${phone})
        OR (${email !== ''} AND lower(coalesce(email, '')) = ${email})
        OR (${tax !== ''} AND upper(coalesce(tax_id, '')) = ${tax}))
      ORDER BY is_active DESC, customer_name LIMIT 10`);
    return this.prisma.customer.findMany({ where: { id: { in: found.map((one) => one.id) } }, select: { id: true, customerCode: true, customerName: true, phone: true, email: true, taxId: true, isActive: true } });
  }

  async convert(user: RequestUser, id: string, dto: ConvertLeadDto) {
    const { row, setup } = await this.leads.visible(user, id);
    if (!row.shopId) throw new BadRequestException('Give the lead to a shop first');
    if (row.statusKind === CrmStatusKind.CONVERTED) return this.leads.get(user, id);
    const { conversion } = setup;
    const gstin = dto.gstin?.toUpperCase() ?? row.contact.organisation?.gstin ?? undefined;
    if (gstin && !isValidGstin(gstin)) throw new BadRequestException('This GSTIN is not valid');

    let customerId = dto.customerId;
    if (customerId) {
      if ((await this.prisma.customer.count({ where: { id: customerId, shopId: row.shopId } })) === 0) throw new BadRequestException('This customer does not belong to the shop of the lead');
    } else {
      const known = await this.matches(user, id, gstin);
      if (known.length > 0) throw new ConflictException({ code: 'CUSTOMER_EXISTS', message: 'This person may be a customer already. Choose the customer.', details: { customers: known } });
      const salesPerson = conversion.keepSalesPerson && row.ownerId ? await this.prisma.salesPerson.findFirst({ where: { companyId: row.companyId, userId: row.ownerId, isActive: true, isGroup: false }, select: { id: true } }) : null;
      const made = await this.customers.create(user, {
        customerName: dto.customerName ?? row.contact.organisation?.name ?? row.contact.name,
        phone: row.contact.phone ?? undefined,
        email: row.contact.email ?? undefined,
        city: row.contact.city ?? undefined,
        taxId: gstin,
        shopId: row.shopId,
        ...(salesPerson ? { salesPersonId: salesPerson.id } : {}),
        ...(conversion.customerGroupId ? { customerGroupId: conversion.customerGroupId } : {}),
      });
      customerId = made.id;
    }

    await this.prisma.$transaction(async (tx) => {
      const lead = (await lockLead(tx, id))!;
      // Converted by somebody else a moment ago: theirs stays.
      if (lead.statusKind === CrmStatusKind.CONVERTED) return;
      await tx.crmContact.update({ where: { id: lead.contactId }, data: { customerId } });
      const linked = await tx.crmLead.update({ where: { id }, data: { customerId, convertedAt: new Date() } });
      const customer = await tx.customer.findUniqueOrThrow({ where: { id: customerId! }, select: { customerName: true, customerCode: true } });
      await addEvent(tx, lead, 'CONVERTED', user.id, { data: { customerId: customerId!, customer: customer.customerName, code: customer.customerCode } });
      await applyFact(tx, setup, linked, 'converted', user.id);
    });
    return this.leads.get(user, id);
  }

  async quote(user: RequestUser, id: string, dto: LeadQuotationDto) {
    const { row } = await this.leads.visible(user, id);
    const customerId = row.customerId ?? row.contact.customerId;
    if (!row.shopId || !customerId) throw new BadRequestException({ code: 'NOT_A_CUSTOMER', message: 'Make the lead a customer first. A quotation needs one.' });
    const quotation = await this.quotations.create(user, { ...dto, customerId, shopId: row.shopId });
    const known = await this.prisma.crmLeadEvent.count({ where: { leadId: id, type: 'QUOTATION', data: { path: ['quotationId'], equals: quotation.id } } });
    if (known === 0) await addEvent(this.prisma, row, 'QUOTATION', user.id, { data: { quotationId: quotation.id, number: quotation.quoteNumber, total: String(quotation.totalValue ?? '') } });
    return { id: quotation.id, quoteNumber: quotation.quoteNumber, status: quotation.status, totalValue: String(quotation.totalValue ?? '') };
  }

  async quotationsOf(user: RequestUser, id: string) {
    await this.leads.visible(user, id);
    const rows = await this.prisma.salesQuotationHeader.findMany({ where: { id: { in: await this.quotationIds(id) } }, orderBy: { createdAt: 'desc' }, select: { id: true, quoteNumber: true, status: true, totalValue: true, quoteDate: true, validUntil: true } });
    return rows.map((row) => ({ ...row, totalValue: row.totalValue?.toString() ?? null }));
  }

  /** Sends a quotation of this lead, the way the quotation page does. */
  async sendQuotation(user: RequestUser, id: string, quotationId: string) {
    await this.leads.visible(user, id);
    if (!(await this.quotationIds(id)).includes(quotationId)) throw new BadRequestException('This quotation does not belong to the lead');
    const sent = await this.quotations.send(user, quotationId);
    return { id: sent.id, status: sent.status, emailDelivery: sent.emailDelivery ?? null };
  }

  private async quotationIds(leadId: string): Promise<string[]> {
    const events = await this.prisma.crmLeadEvent.findMany({ where: { leadId, type: 'QUOTATION' }, select: { data: true } });
    return events.flatMap((one) => (one.data as { quotationId?: string }).quotationId ?? []);
  }
}
