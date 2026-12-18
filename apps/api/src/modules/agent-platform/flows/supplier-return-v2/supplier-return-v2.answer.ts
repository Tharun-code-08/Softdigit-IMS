import { Injectable, OnModuleInit } from '@nestjs/common';
import { PrismaService } from '@/prisma/prisma.service';
import type { OutboundReply } from '../../channels/channel-adapter.interface';
import { draftButtons } from '../../conversation/whatsapp-photos.service';
import { draftBlockers, type ReadingDraft } from '../../reading/reading-draft';
import { ReadingDraftService } from '../../reading/reading-draft.service';
import { TypedReadingService } from '../../reading/typed-reading.service';
import { FlowFormRegistry, type FlowFormHandler, type FormAnswer } from '../flow-form';
import { readContext, SupplierReturnFlowEndpoint } from './supplier-return-v2.endpoint';
import { SUPPLIER_RETURN_V2_FLOW } from './supplier-return-v2.flow';
import { SupplierReturnV2FormService } from './supplier-return-v2.form.service';
import { MAX_LINES } from './supplier-return-v2.state';

const EMPTY_REPLY = 'That return had no items, so I did not make it. Open the menu and start again.';
const CHANGED_REPLY = 'Something on that return is no longer available, so I did not make it. Open the menu and start again.';

/**
 * Takes the finished live supplier return form and makes the approval draft in the chat. What is made comes from the return the
 * server held in the form's session, never from what the phone sent with "Create draft" (which is nothing but the finish): the
 * receipt is read again (a posted one of this person's stores) and every line is checked against what is still left to return.
 * Then it is the same supplier return draft as a typed list or a photo makes, with the receipt and the reason already chosen: the
 * same review, the chat edits and the approval, which is what creates the return.
 */
@Injectable()
export class SupplierReturnV2AnswerHandler implements FlowFormHandler, OnModuleInit {
  readonly key = SUPPLIER_RETURN_V2_FLOW;

  constructor(
    private readonly prisma: PrismaService,
    private readonly typed: TypedReadingService,
    private readonly drafts: ReadingDraftService,
    private readonly form: SupplierReturnV2FormService,
    private readonly endpoint: SupplierReturnFlowEndpoint,
    private readonly forms: FlowFormRegistry,
  ) {}

  onModuleInit(): void {
    // The menu's "Return to supplier" opens by its older key (supplier_return), which prefers this form when it is on.
    this.forms.register(this);
  }

  async handle({ conversation, session, user }: FormAnswer): Promise<OutboundReply> {
    // The permission and the module are checked now, not when the form was sent.
    if (!(await this.form.mayCreate(user))) return { body: '⛔ Your account may not return goods to a supplier.' };
    const { header, lines } = readContext(session.context);
    if (!header || lines.length === 0 || lines.length > MAX_LINES) return { body: EMPTY_REPLY };

    const companyId = user.companyId!;
    const receipt = await this.endpoint.returnableLines(user, header.receiptId);
    if (!receipt) return { body: CHANGED_REPLY };
    const left = new Map(receipt.lines.map((l) => [l.grItemId, l]));
    // Each product once, with what goes back in all: what was said is checked against what is left, line by line.
    const byProduct = new Map<string, { name: string; code: string; uom: string; quantity: number }>();
    for (const line of lines) {
      const open = left.get(line.grItemId);
      if (!open || line.quantity > open.left) return { body: CHANGED_REPLY };
      const total = byProduct.get(open.productId);
      byProduct.set(open.productId, { name: `${open.code} ${open.description}`.slice(0, 60), code: open.code, uom: open.uom, quantity: Math.round(((total?.quantity ?? 0) + line.quantity) * 1000) / 1000 });
    }
    const supplier = await this.prisma.supplier.findFirst({ where: { companyId, isActive: true, supplierName: { equals: receipt.supplier, mode: 'insensitive' } }, select: { id: true } });

    const number = await this.typed.saveChosen({
      user,
      companyId,
      conversationId: conversation.id,
      action: 'supplier_return',
      lines: [...byProduct.entries()].map(([productId, l]) => ({ name: l.name, code: l.code, quantity: l.quantity, unit: l.uom, rate: null, productId, label: l.name, uom: l.uom })),
      party: receipt.supplier,
      supplierId: supplier?.id ?? null,
      date: null,
    });
    try {
      const task = await this.drafts.createFromReading(user, companyId, conversation.id, number, 'supplier_return', {
        supplier: receipt.supplier,
        shopId: receipt.shopId,
        ...(header.remarks ? { remarks: header.remarks } : {}),
        // The receipt and the reason were asked on the form, so the chat does not ask them again.
        choices: { reason: header.reason, document: header.receiptId, documentLabel: receipt.number },
      });
      const blocked = draftBlockers(task.payload as unknown as ReadingDraft).length > 0;
      return { body: task.summary ?? '', buttons: draftButtons(task.taskNumber, blocked), prompt: blocked ? `Task #${task.taskNumber} needs a fix first. What next?` : `Task #${task.taskNumber}: approve it?` };
    } catch (err) {
      // A refusal the person can act on (a permission, a module) is said; anything else is the dispatcher's to answer in a line.
      if (err instanceof Error && /may not|permission|not enabled|switched off/i.test(err.message)) return { body: `I couldn’t make that return. ${err.message}` };
      throw err;
    }
  }
}
