import { OnModuleInit } from '@nestjs/common';
import type { UserChannelLink } from '@prisma/client';
import type { RequestUser } from '@/common/types/request-user';
import { accessibleShopIds } from '@/common/utils/shop-scope';
import { PrismaService } from '@/prisma/prisma.service';
import type { OutboundReply } from '../channels/channel-adapter.interface';
import { draftButtons } from '../conversation/whatsapp-photos.service';
import { draftBlockers, type ReadingDraft } from '../reading/reading-draft';
import { ReadingDraftService } from '../reading/reading-draft.service';
import { TypedReadingService } from '../reading/typed-reading.service';
import { FlowFormRegistry, problemList, type FlowFormHandler, type FormAnswer } from './flow-form';
import { checkListDocAnswer, LIST_DOCS, type ListDocKind, type ListDocOffer, type ListDocPrefill } from './list-document';
import { ListDocumentFormService } from './list-document-form.service';
import { findWarehouse } from './warehouses';

/** A live form that opens in place of the single-screen one when it has been switched on for the person's company. */
export type LiveFormOpener = { open(link: UserChannelLink, user: RequestUser, conversationId: string): Promise<OutboundReply | null> };

/** Who the document is for, and where, as the database has them. */
type Resolved = { name: string | null; shopId: string; customerId?: string };

/**
 * Takes a finished stock count, customer return or supplier return form and makes its draft. The customer (and the warehouse it
 * belongs to) or the supplier and warehouse are read again from the database now, as this person. The items go through the same path as
 * a typed list: kept as a reading with no photo, matched to the company's products, and drafted by the same code, so the review, the
 * chat edits and the approval are those of a photo of the same list. Nothing is created until Approve.
 */
export abstract class ListDocumentAnswerHandler implements FlowFormHandler, OnModuleInit {
  readonly key: ListDocKind;

  protected constructor(
    kind: ListDocKind,
    private readonly prisma: PrismaService,
    private readonly typed: TypedReadingService,
    private readonly drafts: ReadingDraftService,
    private readonly form: ListDocumentFormService,
    private readonly forms: FlowFormRegistry,
    private readonly live?: LiveFormOpener,
  ) {
    this.key = kind;
  }

  onModuleInit(): void {
    this.forms.register(this);
    this.forms.registerOpener(this.key, async ({ link, user, conversationId }) => (await this.live?.open(link, user, conversationId)) ?? this.form.open(this.key, link, user, conversationId));
  }

  async handle({ link, conversation, session, answer, user }: FormAnswer): Promise<OutboundReply> {
    const spec = LIST_DOCS[this.key];
    // The permission and the module are checked now, not when the form was sent.
    if (!(await this.form.mayCreate(this.key, user))) return { body: `⛔ Your account may not make a ${spec.noun} this way.` };
    const offered = (session.context ?? null) as ListDocOffer | null;
    const checked = checkListDocAnswer(spec, answer, offered);
    if (!checked.ok) return this.again(link, user, conversation.id, checked.problems, checked.prefill);
    const { value } = checked;
    const keep: ListDocPrefill = { ...(value.partyId ? { partyId: value.partyId } : {}), ...(value.warehouseId ? { warehouseId: value.warehouseId } : {}), items: value.itemsText, ...(value.remarks ? { remarks: value.remarks } : {}) };

    const found = await this.resolve(user, value.partyId, value.warehouseId);
    if (typeof found === 'string') return this.again(link, user, conversation.id, [found], keep);

    const companyId = user.companyId!;
    const number = await this.typed.saveTyped({ user, companyId, conversationId: conversation.id, action: spec.action, lines: value.lines, party: found.name, date: null });
    try {
      const task = await this.drafts.createFromReading(user, companyId, conversation.id, number, spec.action, {
        ...(spec.party === 'customer' && found.name ? { customer: found.name } : {}),
        ...(spec.party === 'customer' && found.customerId ? { customerId: found.customerId } : {}),
        ...(spec.party === 'supplier' && found.name ? { supplier: found.name } : {}),
        shopId: found.shopId,
        ...(value.remarks ? { remarks: value.remarks } : {}),
      });
      const blocked = draftBlockers(task.payload as unknown as ReadingDraft).length > 0;
      const more = value.truncated ? `\n\nOnly the first 200 lines were read. Send the rest as another ${spec.noun}.` : '';
      return { body: `${task.summary ?? ''}${more}`, buttons: draftButtons(task.taskNumber, blocked), prompt: blocked ? `Task #${task.taskNumber} needs a fix first. What next?` : `Task #${task.taskNumber}: approve it?` };
    } catch (err) {
      // A refusal the person can act on (a permission, a module) is said; anything else is the dispatcher's to answer in a line.
      if (err instanceof Error && /may not|permission|not enabled|switched off/i.test(err.message)) return { body: `I couldn’t make that ${spec.noun}. ${err.message}` };
      throw err;
    }
  }

  /** What only the database knows. A string is the problem. */
  private async resolve(user: RequestUser, partyId: string | null, warehouseId: string | null): Promise<Resolved | string> {
    const spec = LIST_DOCS[this.key];
    if (spec.party === 'customer') {
      const customer = await this.prisma.customer.findFirst({ where: { id: partyId!, isActive: true, shopId: { in: accessibleShopIds(user) }, shop: { companyId: user.companyId!, isActive: true } }, select: { id: true, customerName: true, shopId: true } });
      return customer ? { name: customer.customerName, shopId: customer.shopId, customerId: customer.id } : 'That customer is not available. Choose another.';
    }
    const warehouse = await findWarehouse(this.prisma, user, warehouseId!);
    if (!warehouse) return 'That warehouse is not available to you. Choose another.';
    if (spec.party === 'supplier') {
      const supplier = await this.prisma.supplier.findFirst({ where: { id: partyId!, companyId: user.companyId!, isActive: true }, select: { supplierName: true } });
      return supplier ? { name: supplier.supplierName, shopId: warehouse.id } : 'That supplier is not available. Choose another.';
    }
    return { name: null, shopId: warehouse.id };
  }

  private async again(link: UserChannelLink, user: RequestUser, conversationId: string, problems: string[], prefill: ListDocPrefill): Promise<OutboundReply> {
    const list = problemList(problems);
    const reopened = await this.form.open(this.key, link, user, conversationId, prefill);
    if (!reopened) return { body: `I couldn’t use the form:\n${list}\n\nPlease start again from the menu: ${LIST_DOCS[this.key].menuPath}.` };
    return { ...reopened, body: `I couldn’t use the form:\n${list}\n\nHere it is again with your answers kept.` };
  }
}
