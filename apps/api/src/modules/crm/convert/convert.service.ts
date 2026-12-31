import { BadRequestException, ConflictException, Injectable } from '@nestjs/common';
import { CrmStatusKind, Prisma } from '@prisma/client';
import { phoneKey } from '../../../common/matching/name-matching';
import type { RequestUser } from '../../../common/types/request-user';
import { isValidGstin } from '../../../common/utils/gstin';
import { PrismaService } from '../../../prisma/prisma.service';
import { CustomersService } from '../../customers/customers.service';
import { SalesQuotationsService } from '../../sales-quotations/sales-quotations.service';
import { DealQuotationsService } from '../deals/deal-quotations.service';
import { lockPerson } from '../people/same-person';
import { applyFact, addEvent } from '../leads/lead-store';
import { LeadsService } from '../leads/leads.service';
import type { CrmSetup } from '../setup/crm-setup.schema';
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
    private readonly dealQuotations: DealQuotationsService,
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
    const { row, setup, scope } = await this.leads.visible(user, id);
    if (!row.shopId) throw new BadRequestException('Give the lead to a shop first');
    if (row.statusKind === CrmStatusKind.CONVERTED) return this.leads.get(user, id);
    const gstin = dto.gstin?.toUpperCase() ?? row.contact.organisation?.gstin ?? undefined;
    if (gstin && !isValidGstin(gstin)) throw new BadRequestException('This GSTIN is not valid');

    // The person stays locked while the customer is made, so two people who press Convert at once make one customer.
    await this.prisma.$transaction(async (tx) => {
      await lockPerson(tx, row.personId);
      const lead = await this.leads.lockVisible(tx, scope, id);
      if (lead.statusKind === CrmStatusKind.CONVERTED) return;
      const customerId = dto.customerId ? await this.known(row.shopId!, dto.customerId) : await this.make(user, row, setup.conversion, dto.customerName, gstin);
      await tx.crmContact.update({ where: { id: lead.contactId }, data: { customerId } });
      if (dto.gstin && gstin && row.contact.organisation) await tx.crmOrganisation.update({ where: { id: row.contact.organisation.id }, data: { gstin } });
      const linked = await tx.crmLead.update({ where: { id }, data: { customerId, convertedAt: new Date() } });
      const customer = await tx.customer.findUniqueOrThrow({ where: { id: customerId }, select: { customerName: true, customerCode: true } });
      await addEvent(tx, lead, 'CONVERTED', user.id, { data: { customerId, customer: customer.customerName, code: customer.customerCode } });
      await applyFact(tx, setup, linked, 'converted', user.id);
    }, { timeout: 30_000 });
    return this.leads.get(user, id);
  }

  private async known(shopId: string, customerId: string): Promise<string> {
    if ((await this.prisma.customer.count({ where: { id: customerId, shopId } })) === 0) throw new BadRequestException('This customer does not belong to the shop of the lead');
    return customerId;
  }

  private async make(user: RequestUser, row: Awaited<ReturnType<LeadsService['visible']>>['row'], conversion: CrmSetup['conversion'], name: string | undefined, gstin: string | undefined): Promise<string> {
    const known = await this.matches(user, row.id, gstin);
    if (known.length > 0) throw new ConflictException({ code: 'CUSTOMER_EXISTS', message: 'This person may be a customer already. Choose the customer.', details: { customers: known } });
    const salesPerson = conversion.keepSalesPerson && row.ownerId ? await this.prisma.salesPerson.findFirst({ where: { companyId: row.companyId, userId: row.ownerId, isActive: true, isGroup: false }, select: { id: true } }) : null;
    const { id } = await this.customers.create(user, {
      customerName: name ?? row.contact.organisation?.name ?? row.contact.name,
      phone: row.contact.phone ?? undefined,
      email: row.contact.email ?? undefined,
      city: row.contact.city ?? undefined,
      taxId: gstin,
      shopId: row.shopId!,
      ...(salesPerson ? { salesPersonId: salesPerson.id } : {}),
      ...(conversion.customerGroupId ? { customerGroupId: conversion.customerGroupId } : {}),
    });
    return id;
  }

  async quote(user: RequestUser, id: string, dto: LeadQuotationDto) {
    const { row, setup } = await this.leads.visible(user, id);
    const customerId = row.customerId ?? row.contact.customerId;
    if (!row.shopId || !customerId) throw new BadRequestException({ code: 'NOT_A_CUSTOMER', message: 'Make the lead a customer first. A quotation needs one.' });
    const productIds = [...new Set(dto.items.map((item) => item.productId))];
    if ((await this.prisma.product.count({ where: { id: { in: productIds }, companyId: row.companyId } })) !== productIds.length) throw new BadRequestException('A product of this quotation does not exist');
    const deal = await this.dealQuotations.onlyOpenDeal(setup, row.id);
    const quotation = await this.quotations.create(user, { ...dto, customerId, shopId: row.shopId }, deal ? await this.dealQuotations.linkFor(setup, deal) : { crmLeadId: row.id });
    if (deal) await this.dealQuotations.made(setup, deal.id, quotation, user.id);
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
    return { id: sent.id, status: sent.status, emailDelivery: sent.emailDelivery ?? null, whatsappDelivery: 'whatsappDelivery' in sent ? sent.whatsappDelivery : null };
  }

  private async quotationIds(leadId: string): Promise<string[]> {
    const events = await this.prisma.crmLeadEvent.findMany({ where: { leadId, type: 'QUOTATION' }, select: { data: true } });
    return events.flatMap((one) => (one.data as { quotationId?: string }).quotationId ?? []);
  }
}
