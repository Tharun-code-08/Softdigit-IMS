import { Injectable, OnModuleInit } from '@nestjs/common';
import type { UserChannelLink } from '@prisma/client';
import type { RequestUser } from '@/common/types/request-user';
import { accessibleShopIds } from '@/common/utils/shop-scope';
import { PrismaService } from '@/prisma/prisma.service';
import type { OutboundReply } from '../channels/channel-adapter.interface';
import { draftButtonsFor } from '../conversation/whatsapp-photos.service';
import { draftBlockers, type ReadingDraft } from '../reading/reading-draft';
import { ReadingDraftService } from '../reading/reading-draft.service';
import { TypedReadingService } from '../reading/typed-reading.service';
import { FlowFormRegistry, problemList, type FlowFormHandler, type FormAnswer } from './flow-form';
import { checkSalesOrderAnswer, type CustomerChoice, type SalesOrderAnswer, type SalesOrderOffer, type SalesOrderPrefill } from './sales-order-answer';
import { SalesOrderFormService } from './sales-order-form.service';
import { SALES_ORDER_FLOW } from './sales-order.flow';

/** The customer and warehouse the order is for, as the database has them. */
type Resolved = { name: string; shopId: string; customerId?: string };

/**
 * Takes a finished "New sales order" form and makes the sales order draft. The customer is read again from the database by id, as a
 * customer of a shop this person may act in (the name on the draft is the stored one, never what the form carried), and the order is
 * raised in that customer's warehouse. A customer typed under "Other" is looked up by name in the warehouse the form named, and is
 * added only when the order is approved. The items go through the same path as a typed list, so the review, the chat edits ("3 qty 20"),
 * the stock note and the approval are the same as for a photo of the order. Nothing is created until Approve.
 */
@Injectable()
export class SalesOrderAnswerHandler implements FlowFormHandler, OnModuleInit {
  readonly key = SALES_ORDER_FLOW;

  constructor(
    private readonly prisma: PrismaService,
    private readonly typed: TypedReadingService,
    private readonly drafts: ReadingDraftService,
    private readonly form: SalesOrderFormService,
    private readonly forms: FlowFormRegistry,
  ) {}

  onModuleInit(): void {
    this.forms.register(this);
    this.forms.registerOpener(this.key, ({ link, user, conversationId }) => this.form.open(link, user, conversationId));
  }

  async handle({ link, conversation, session, answer, user }: FormAnswer): Promise<OutboundReply> {
    // The permission and the module are checked now, not when the form was sent.
    if (!(await this.form.mayCreate(user))) return { body: '⛔ Your account may not create sales orders.' };
    const offered = (session.context ?? null) as SalesOrderOffer | null;
    const checked = checkSalesOrderAnswer(answer, offered);
    if (!checked.ok) return this.again(link, user, conversation.id, checked.problems, checked.prefill);

    const found = await this.resolve(user, checked.value.customer, offered);
    if (typeof found === 'string') return this.again(link, user, conversation.id, [found], this.keep(checked.value));

    const companyId = user.companyId!;
    const number = await this.typed.saveTyped({ user, companyId, conversationId: conversation.id, action: 'sales_order', lines: checked.value.lines, party: found.name, date: null });
    try {
      const task = await this.drafts.createFromReading(user, companyId, conversation.id, number, 'sales_order', {
        customer: found.name,
        ...(found.customerId ? { customerId: found.customerId } : {}),
        shopId: found.shopId,
        ...(checked.value.remarks ? { remarks: checked.value.remarks } : {}),
      });
      const blocked = draftBlockers(task.payload as unknown as ReadingDraft).length > 0;
      const more = checked.value.truncated ? '\n\nOnly the first 200 lines were read. Send the rest as another order.' : '';
      return { body: `${task.summary ?? ''}${more}`, buttons: draftButtonsFor(task.taskNumber, task.payload as unknown as ReadingDraft), prompt: blocked ? `Task #${task.taskNumber} needs a fix first. What next?` : `Task #${task.taskNumber}: approve it?` };
    } catch (err) {
      // A refusal the person can act on (a permission, a module) is said; anything else is the dispatcher's to answer in a line.
      if (err instanceof Error && /may not|permission|not enabled|switched off/i.test(err.message)) return { body: `I couldn’t make that order. ${err.message}` };
      throw err;
    }
  }

  /** What only the database knows: the customer's stored name and warehouse, and that the person may act in it. A string is the problem. */
  private async resolve(user: RequestUser, choice: CustomerChoice, offered: SalesOrderOffer | null): Promise<Resolved | string> {
    const shops = accessibleShopIds(user);
    if (choice.kind === 'listed') {
      const customer = await this.prisma.customer.findFirst({ where: { id: choice.id, isActive: true, shopId: { in: shops }, shop: { companyId: user.companyId!, isActive: true } }, select: { id: true, customerName: true, shopId: true } });
      return customer ? { name: customer.customerName, shopId: customer.shopId, customerId: customer.id } : 'That customer is not available. Choose another.';
    }
    const shopId = offered?.newCustomerShopId;
    if (!shopId || !shops.includes(shopId)) return 'A new customer cannot be added from here. Choose one from the list.';
    const shop = await this.prisma.shop.findFirst({ where: { id: shopId, companyId: user.companyId!, isActive: true }, select: { id: true } });
    if (!shop) return 'That warehouse is not available. Choose a customer from the list.';
    // A name that is already a customer there is that customer, not a second one.
    const existing = await this.prisma.customer.findFirst({ where: { shopId, isActive: true, customerName: { equals: choice.name, mode: 'insensitive' } }, select: { id: true, customerName: true } });
    return existing ? { name: existing.customerName, shopId, customerId: existing.id } : { name: choice.name, shopId };
  }

  /** Everything that was fine, to open the form again with. The items are kept as they were typed. */
  private keep(value: SalesOrderAnswer): SalesOrderPrefill {
    return {
      ...(value.customer.kind === 'listed' ? { customerId: value.customer.id } : { customerName: value.customer.name }),
      items: value.itemsText,
      ...(value.remarks ? { remarks: value.remarks } : {}),
    };
  }

  private async again(link: UserChannelLink, user: RequestUser, conversationId: string, problems: string[], prefill: SalesOrderPrefill): Promise<OutboundReply> {
    const list = problemList(problems);
    const reopened = await this.form.open(link, user, conversationId, prefill);
    if (!reopened) return { body: `I couldn’t use the form:\n${list}\n\nPlease start again from the menu: Sales Orders, then Create a sales order.` };
    return { ...reopened, body: `I couldn’t use the form:\n${list}\n\nHere it is again with your answers kept.` };
  }
}
