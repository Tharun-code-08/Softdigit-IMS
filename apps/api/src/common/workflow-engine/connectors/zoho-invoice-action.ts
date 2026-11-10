import { GstSupplyType, Prisma } from '@prisma/client';
import { INVOICE_LINK } from '@/common/integrations/shopify/shopify-invoice-orders';
import {
  createContact,
  createInvoice,
  createItem,
  findContact,
  findInvoice,
  findItem,
  getInvoice,
  GSTIN,
  gstinState,
  markInvoiceSent,
  recordPayment,
  voidInvoice,
  ZOHO_CONTACT_LINK,
  ZOHO_GENERIC_ITEM_LINK,
  ZOHO_INVOICE_ACTION,
  zohoInvoiceReference,
  type ZohoContactRef,
  type ZohoInvoiceLine,
  type ZohoInvoiceRef,
  type ZohoItemInput,
} from '@/common/integrations/zoho/zoho-invoices';
import type { ZohoCall } from '@/common/integrations/zoho/zoho-books';
import { resolveGstSupplyType, shopGstins } from '@/common/utils/gst-supply-type';
import type { Contract } from '../plugins/contract';
import type { ActionContext, ActionResult, WorkflowAction } from '../plugins/action-registry';
import { PRODUCT_LINK } from './shopify-actions';
import { zohoCall, zohoFailure, zohoFinal, zohoOrg, type ZohoActionDeps, type ZohoOrg } from './zoho-actions';

const round2 = (n: number) => Math.round(n * 100) / 100;
/** A tax map key: the supply and the rate, as a number with no trailing zeros ("intra:18", "inter:0.25"). */
export const taxKey = (supply: 'intra' | 'inter', rate: number) => `${supply}:${Number(rate.toFixed(4))}`;
const ymd = (d: Date) => d.toISOString().slice(0, 10);

type Invoice = NonNullable<Awaited<ReturnType<ZohoInvoiceSyncAction['invoice']>>>;
type LinkDetail = { number?: string; customerId?: string | null };
/** A line to send, and the item it names: linked by (entity, localId), the connection's own when localId is null. */
type PlannedLine = { item: { localId: string | null; entity: string; make: ZohoItemInput }; line: Omit<ZohoInvoiceLine, 'itemId'> };
/** The item a line that is not a product names: one per Zoho organization. */
export const GENERIC_ITEM = 'SoftdigitIMS invoice';

/**
 * Invoices out to Zoho Books (#195): an issued SoftdigitIMS invoice becomes a Zoho Books invoice under
 * its own number, once, and follows the invoice after that: sent, paid as it is paid, voided when it is.
 *
 * - The customer is its Zoho contact: linked, found by name ("Name (CODE)", contact names being
 *   unique in Zoho), or made, with its GSTIN and the state it names when it has one.
 * - Each line names an item, as Zoho requires: the product's (linked, found by name, or made with
 *   its SKU and HSN code); an invoice that is not its sales order's whole goes as one line of a
 *   SoftdigitIMS item for its amount.
 * - Each line's GST is the sync's tax map: the Zoho tax picked for the supply (intra- or inter-state,
 *   as the sales order or the two GSTINs say) and the rate. A rate the map lacks stops the invoice,
 *   which is never sent with a guessed tax; a 0% line without one goes without a tax.
 * - The place of supply is the shop's state for an intra-state supply and the customer's for an
 *   inter-state one, as their GSTINs say (in Zoho's state codes); else the contact's own place.
 * - Its shop is one the sync sends (every shop when it names none), and a Zoho organization keeps one
 *   GSTIN's books: a sync naming no shops sends nothing new while the company's shops are under more
 *   than one. An invoice already in Zoho is followed whatever its shop.
 * - Exactly once: the invoice number is unique in a Zoho organization, and the invoice's id is its
 *   reference, so an invoice made for it earlier is found and taken, and one under its number made
 *   otherwise is refused.
 * - Payments: what is paid in SoftdigitIMS and Zoho does not have yet is recorded against it, from
 *   Zoho's own figure each time, so a retry never records it twice.
 */
export class ZohoInvoiceSyncAction implements WorkflowAction {
  readonly type = ZOHO_INVOICE_ACTION;
  readonly executable = true;
  readonly contract: Contract = {
    version: 1,
    strict: true,
    description: 'Send the invoice to Zoho Books, then record its payments or void it as the invoice changes (an invoice sync, #195).',
    params: {
      connection: { type: 'string', description: 'Name of a Zoho Books connection', required: true },
      taxes: { type: 'object', description: 'The tax map: "intra:18" or "inter:18" to a Zoho tax id', required: true },
    },
  };

  constructor(
    private readonly deps: ZohoActionDeps,
    private readonly now: () => Date = () => new Date(),
  ) {}

  /** The run's invoice, only if it is one of the company's. */
  invoice(ctx: ActionContext) {
    return this.deps.prisma.invoiceHeader.findFirst({
      where: { id: ctx.invoiceId, shop: { companyId: ctx.companyId } },
      select: {
        id: true,
        shopId: true,
        invoiceNumber: true,
        invoiceDate: true,
        dueDate: true,
        status: true,
        totalValue: true,
        taxAmount: true,
        paidValue: true,
        shop: { select: { taxId: true } },
        customer: { select: { id: true, customerCode: true, customerName: true, taxId: true, street: true, city: true, state: true, postalCode: true, country: true } },
        salesOrder: {
          select: {
            totalValue: true,
            gstSupplyType: true,
            items: {
              select: {
                productId: true,
                quantity: true,
                uom: true,
                unitPrice: true,
                discountAmount: true,
                cgstRate: true,
                sgstRate: true,
                igstRate: true,
                product: { select: { productCode: true, description: true, hsnCode: true, sellingPrice: true } },
              },
            },
          },
        },
      },
    });
  }

  async execute(ctx: ActionContext, params?: Readonly<Record<string, unknown>>): Promise<ActionResult> {
    if (!ctx.invoiceId) return zohoFinal('no invoice to send');
    const org = await zohoOrg(this.deps.connections, params?.connection);
    if ('failed' in org) return org.failed;
    const { prisma } = this.deps;
    const invoice = await this.invoice(ctx);
    if (!invoice) return zohoFinal(`invoice ${ctx.invoiceId} is not one of this company's`);
    const number = invoice.invoiceNumber;
    if (invoice.status === 'DRAFT') return { performed: true, detail: `zoho: ${number} is a draft; not sent` };
    const call = zohoCall(this.deps, this.type, ctx);
    const reference = zohoInvoiceReference(invoice.id);
    try {
      const where = { connectionId_entity_localId: { connectionId: org.id, entity: INVOICE_LINK, localId: invoice.id } };
      const link = await prisma.integrationLink.findUnique({ where, select: { id: true, externalId: true, detail: true } });
      const notes: string[] = [];
      let ref: ZohoInvoiceRef;
      let customerId: string | null;
      if (!link) {
        if (invoice.status === 'VOID') return { performed: true, detail: `zoho: ${number} is void; not sent` };
        const earlier = await findInvoice(org.access, number, call);
        if (earlier && earlier.reference !== reference) return zohoFinal(`invoice number ${number} is taken in Zoho Books by another invoice`);
        if (earlier) {
          ref = earlier;
          customerId = earlier.customerId;
          notes.push(`found ${number}, made for it earlier`);
        } else {
          // Its shop first: one this sync sends, and of the organization's GSTIN.
          const settings = await this.settings(ctx, org, params);
          if (settings.shopIds && !settings.shopIds.includes(invoice.shopId)) return { performed: true, detail: `zoho: ${number} is of a shop this sync does not send; not sent` };
          if (!settings.shopIds) {
            const gstins = shopGstins(await prisma.shop.findMany({ where: { companyId: ctx.companyId }, select: { taxId: true } }));
            if (gstins.length > 1) {
              return zohoFinal(`${number}: this company's shops are under more than one GSTIN (${gstins.join(', ')}): name the shops of one in the sync, as a Zoho Books organization keeps one GSTIN's books`);
            }
          }
          // Every line's tax next: nothing is made in Zoho for an invoice that cannot go.
          const plan = this.plan(invoice, settings.taxes);
          if ('problem' in plan) return zohoFinal(`${number}: ${plan.problem}`);
          const contact = await this.contact(ctx, org, invoice, call);
          const lines: ZohoInvoiceLine[] = [];
          for (const p of plan.lines) lines.push({ ...p.line, itemId: await this.item(ctx, org, p.item.localId ?? org.id, p.item.entity, p.item.make, call) });
          // The shop's state for an intra-state supply, the customer's for an inter-state one, as their GSTINs
          // say; else the contact's place, as Zoho keeps it (which Zoho also takes when none is given).
          const placeOfSupply = gstinState(plan.supply === 'intra' ? invoice.shop.taxId : invoice.customer.taxId) ?? contact.placeOfContact;
          const input = { customerId: contact.contactId, number, reference, date: ymd(invoice.invoiceDate), dueDate: invoice.dueDate ? ymd(invoice.dueDate) : null, placeOfSupply, lines };
          try {
            ref = await createInvoice(org.access, input, call);
          } catch (err) {
            // Another run made it a moment ago: take that one.
            const now = await findInvoice(org.access, number, call).catch(() => null);
            if (!now || now.reference !== reference) throw err;
            ref = now;
          }
          customerId = ref.customerId ?? contact.contactId;
          notes.push(`created ${ref.number || number}`);
          const total = Number(invoice.totalValue);
          if (Math.abs(ref.total - total) > 0.01) notes.push(`Zoho's total ${ref.total.toFixed(2)} differs from the invoice's ${total.toFixed(2)}`);
        }
        await prisma.integrationLink.upsert({
          where,
          create: { companyId: ctx.companyId, connectionId: org.id, entity: INVOICE_LINK, localId: invoice.id, externalId: ref.invoiceId, detail: { number, customerId } as Prisma.InputJsonValue },
          update: {},
        });
      } else {
        ref = await getInvoice(org.access, link.externalId, call);
        customerId = ref.customerId ?? (link.detail as LinkDetail | null)?.customerId ?? null;
        notes.push(`${number} is in Zoho Books`);
      }

      // Level with the invoice.
      if (invoice.status === 'VOID') {
        if (ref.status !== 'void') {
          await voidInvoice(org.access, ref.invoiceId, call);
          notes.push('voided it');
        }
        return { performed: true, detail: `zoho: ${notes.join(', ')}` };
      }
      if (ref.status === 'draft') {
        await markInvoiceSent(org.access, ref.invoiceId, call);
        notes.push('marked it sent');
      }
      // What is paid here and not there, from Zoho's own figure: a retry never records it twice.
      const owed = round2(Math.min(Number(invoice.paidValue) - ref.paid, ref.balance));
      if (owed > 0.005) {
        if (!customerId) return zohoFinal(`${number}: Zoho Books did not say whose invoice it is, so ${owed.toFixed(2)} paid is not recorded`);
        await recordPayment(org.access, { customerId, invoiceId: ref.invoiceId, amount: owed, date: ymd(this.now()), reference }, call);
        notes.push(`recorded ${owed.toFixed(2)} paid`);
      }
      return { performed: true, detail: `zoho: ${notes.join(', ')}` };
    } catch (err) {
      return zohoFailure(err);
    }
  }

  /**
   * The sync's settings as they are now, while it still sends to this connection, so a run retried
   * after a missing rate is added uses it: its tax map and its shops. Else the tax map the run was
   * queued with, for every shop.
   */
  private async settings(ctx: ActionContext, org: ZohoOrg, params?: Readonly<Record<string, unknown>>): Promise<{ taxes: Readonly<Record<string, unknown>>; shopIds: readonly string[] | null }> {
    const queued = { taxes: (params?.taxes ?? {}) as Record<string, unknown>, shopIds: null };
    if (!ctx.syncId) return queued;
    const sync = await this.deps.prisma.integrationSync.findFirst({ where: { id: ctx.syncId, companyId: ctx.companyId }, select: { connectionId: true, entity: true, options: true } });
    const { taxes, shopIds } = (sync?.options ?? {}) as { taxes?: unknown; shopIds?: unknown };
    if (!sync || sync.connectionId !== org.id || sync.entity !== 'invoice' || !taxes || typeof taxes !== 'object' || Array.isArray(taxes)) return queued;
    return { taxes: taxes as Record<string, unknown>, shopIds: Array.isArray(shopIds) && shopIds.length ? (shopIds as string[]) : null };
  }

  /** The customer's Zoho contact: linked, found by its name, or made. */
  private async contact(ctx: ActionContext, org: ZohoOrg, invoice: Invoice, call: ZohoCall): Promise<ZohoContactRef> {
    const { prisma } = this.deps;
    const c = invoice.customer;
    const where = { connectionId_entity_localId: { connectionId: org.id, entity: ZOHO_CONTACT_LINK, localId: c.id } };
    const linked = await prisma.integrationLink.findUnique({ where, select: { externalId: true, detail: true } });
    if (linked) return { contactId: linked.externalId, placeOfContact: (linked.detail as { placeOfContact?: string | null } | null)?.placeOfContact ?? null };
    // Zoho searches contact names of up to 100 characters.
    const name = `${c.customerName} (${c.customerCode})`.slice(0, 100);
    const gstin = c.taxId && GSTIN.test(c.taxId.trim().toUpperCase()) ? c.taxId.trim().toUpperCase() : null;
    const found =
      (await findContact(org.access, name, call)) ??
      (await createContact(org.access, { name, gstin, address: { street: c.street, city: c.city, state: c.state, zip: c.postalCode, country: c.country } }, call));
    await prisma.integrationLink.upsert({
      where,
      create: { companyId: ctx.companyId, connectionId: org.id, entity: ZOHO_CONTACT_LINK, localId: c.id, externalId: found.contactId, detail: { placeOfContact: found.placeOfContact } as Prisma.InputJsonValue },
      update: {},
    });
    return found;
  }

  /** A line's item: the product's (linked, found by name, or made), or the SoftdigitIMS item of an invoice's amount. */
  private async item(ctx: ActionContext, org: ZohoOrg, localId: string, entity: string, make: ZohoItemInput, call: ZohoCall) {
    const { prisma } = this.deps;
    const where = { connectionId_entity_localId: { connectionId: org.id, entity, localId } };
    const linked = await prisma.integrationLink.findUnique({ where, select: { externalId: true } });
    if (linked) return linked.externalId;
    const itemId = (await findItem(org.access, make.name, call)) ?? (await createItem(org.access, make, call));
    await prisma.integrationLink.upsert({
      where,
      create: { companyId: ctx.companyId, connectionId: org.id, entity, localId, externalId: itemId, detail: { name: make.name } as Prisma.InputJsonValue },
      update: {},
    });
    return itemId;
  }

  /**
   * The invoice's lines as Zoho takes them, each with the item it names and its tax, and the supply
   * they go under; or why the invoice cannot go. Nothing is asked of Zoho here.
   */
  plan(invoice: Invoice, taxes: Readonly<Record<string, unknown>>): { supply: 'intra' | 'inter'; lines: PlannedLine[] } | { problem: string } {
    const total = Number(invoice.totalValue);
    const tax = Number(invoice.taxAmount);
    const whole = invoice.salesOrder && Math.abs(Number(invoice.salesOrder.totalValue) - total) < 0.01 ? invoice.salesOrder : null;
    // The sales order's own supply type when the invoice is all of it; else as the two GSTINs say.
    const type = whole?.gstSupplyType ?? resolveGstSupplyType({ shopTaxId: invoice.shop.taxId, customerTaxId: invoice.customer.taxId });
    const supply = type === GstSupplyType.INTER_STATE ? 'inter' : 'intra';
    const taxFor = (rate: number): { taxId: string | null } | { problem: string } => {
      const id = taxes[taxKey(supply, Math.max(0, rate))];
      if (typeof id === 'string') return { taxId: id };
      // A 0% line the map has no tax for goes without one; any other rate needs its tax.
      if (rate <= 0) return { taxId: null };
      return { problem: `no Zoho Books tax is mapped for ${supply}-state ${Number(rate.toFixed(4))}%: add it to the sync's tax map` };
    };
    const lines: PlannedLine[] = [];
    if (whole) {
      for (const i of whole.items) {
        const t = taxFor(supply === 'inter' ? Number(i.igstRate) : Number(i.cgstRate) + Number(i.sgstRate));
        if ('problem' in t) return t;
        const name = `${i.product.productCode} ${i.product.description}`.slice(0, 100);
        lines.push({
          item: { localId: i.productId, entity: PRODUCT_LINK, make: { name, rate: Number(i.product.sellingPrice), sku: i.product.productCode, hsnOrSac: i.product.hsnCode, productType: 'goods' } },
          line: { rate: Number(i.unitPrice), quantity: Number(i.quantity), discountAmount: Number(i.discountAmount), taxId: t.taxId, hsnOrSac: i.product.hsnCode, unit: i.uom },
        });
      }
    } else {
      // Part of a sales order, or none: one line for the amount before tax, at the rate its tax makes.
      const net = round2(total - tax);
      const t = taxFor(net > 0 ? round2((tax / net) * 100) : 0);
      if ('problem' in t) return t;
      lines.push({
        item: { localId: null, entity: ZOHO_GENERIC_ITEM_LINK, make: { name: GENERIC_ITEM, rate: 0, productType: 'service' } },
        line: { name: `Invoice ${invoice.invoiceNumber}`, rate: net, quantity: 1, discountAmount: 0, taxId: t.taxId },
      });
    }
    return { supply, lines };
  }
}
