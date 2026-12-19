import { Injectable, OnModuleInit } from '@nestjs/common';
import { accessibleShopIds } from '@/common/utils/shop-scope';
import { PrismaService } from '@/prisma/prisma.service';
import type { OutboundReply } from '../../channels/channel-adapter.interface';
import { draftButtons } from '../../conversation/whatsapp-photos.service';
import { draftBlockers, type ReadingDraft } from '../../reading/reading-draft';
import { ReadingDraftService } from '../../reading/reading-draft.service';
import { TypedReadingService } from '../../reading/typed-reading.service';
import { FlowFormRegistry, type FlowFormHandler, type FormAnswer } from '../flow-form';
import { PurchaseOrderFormService } from '../purchase-order-form.service';
import { readContext } from './purchase-order-v2.endpoint';
import { PURCHASE_ORDER_V2_FLOW } from './purchase-order-v2.flow';
import { MAX_LINES } from './purchase-order-v2.state';

const EMPTY_REPLY = 'That order had no items, so I did not make it. Open the menu and start again.';
const CHANGED_REPLY = 'Something on that order is no longer available, so I did not make it. Open the menu and start again.';

/**
 * Takes the finished live purchase order form and makes the approval draft in the chat. What is made comes from the order the
 * server held in the form's session, never from what the phone sent with "Create order" (which is nothing but the finish): the
 * supplier is read again from the database, the warehouse must still be one this person may use, and every product must still
 * be active for the company. Then it is the same draft as every other purchase order: the same review, the chat edits and the
 * approval, and nothing is created until Approve.
 */
@Injectable()
export class PurchaseOrderV2AnswerHandler implements FlowFormHandler, OnModuleInit {
  readonly key = PURCHASE_ORDER_V2_FLOW;

  constructor(
    private readonly prisma: PrismaService,
    private readonly typed: TypedReadingService,
    private readonly drafts: ReadingDraftService,
    private readonly form: PurchaseOrderFormService,
    private readonly forms: FlowFormRegistry,
  ) {}

  onModuleInit(): void {
    this.forms.register(this);
  }

  async handle({ conversation, session, user }: FormAnswer): Promise<OutboundReply> {
    // The permission and the module are checked now, not when the form was sent.
    if (!(await this.form.mayCreate(user))) return { body: '⛔ Your account may not create purchase orders.' };
    const context = readContext(session.context);
    const { order, lines } = context;
    if (!order || lines.length === 0 || lines.length > MAX_LINES) return { body: EMPTY_REPLY };

    const companyId = user.companyId!;
    if (!accessibleShopIds(user).includes(order.warehouseId)) return { body: 'That warehouse is not one you can use. Open the menu and start again.' };
    const shop = await this.prisma.shop.findFirst({ where: { id: order.warehouseId, isActive: true }, select: { id: true } });
    if (!shop) return { body: CHANGED_REPLY };
    let supplierName: string;
    let supplierId: string | null = null;
    if (order.supplier.kind === 'typed') {
      supplierName = order.supplier.name;
    } else {
      const supplier = await this.prisma.supplier.findFirst({ where: { id: order.supplier.id, companyId, isActive: true }, select: { id: true, supplierName: true } });
      if (!supplier) return { body: CHANGED_REPLY };
      supplierName = supplier.supplierName;
      supplierId = supplier.id;
    }
    const productIds = [...new Set(lines.map((l) => l.productId))];
    const products = await this.prisma.product.findMany({ where: { id: { in: productIds }, companyId, isActive: true }, select: { id: true, productCode: true } });
    const codeOf = new Map(products.map((p) => [p.id, p.productCode]));
    if (productIds.some((id) => !codeOf.has(id))) return { body: CHANGED_REPLY };

    const number = await this.typed.saveChosen({
      user,
      companyId,
      conversationId: conversation.id,
      action: 'purchase_order',
      lines: lines.map((l) => ({ name: l.label, code: codeOf.get(l.productId) ?? null, quantity: l.quantity, unit: l.uom, rate: l.rate, productId: l.productId, label: l.label, uom: l.uom })),
      party: supplierName,
      supplierId,
      date: order.poDate,
    });
    try {
      const task = await this.drafts.createFromReading(user, companyId, conversation.id, number, 'purchase_order', {
        supplier: supplierName,
        shopId: order.warehouseId,
        ...(order.remarks ? { remarks: order.remarks } : {}),
        paymentTerms: order.paymentTerms,
      });
      const blocked = draftBlockers(task.payload as unknown as ReadingDraft).length > 0;
      return { body: task.summary ?? '', buttons: draftButtons(task.taskNumber, blocked), prompt: blocked ? `Task #${task.taskNumber} needs a fix first. What next?` : `Task #${task.taskNumber}: approve it?` };
    } catch (err) {
      // A refusal the person can act on (a permission, a module) is said; anything else is the dispatcher's to answer in a line.
      if (err instanceof Error && /may not|permission|not enabled|switched off/i.test(err.message)) return { body: `I couldn’t make that order. ${err.message}` };
      throw err;
    }
  }
}
