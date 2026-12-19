import { Injectable, OnModuleInit } from '@nestjs/common';
import { accessibleShopIds } from '@/common/utils/shop-scope';
import { PrismaService } from '@/prisma/prisma.service';
import type { OutboundReply } from '../../channels/channel-adapter.interface';
import { draftButtons } from '../../conversation/whatsapp-photos.service';
import { draftBlockers, type ReadingDraft } from '../../reading/reading-draft';
import { ReadingDraftService } from '../../reading/reading-draft.service';
import { TypedReadingService } from '../../reading/typed-reading.service';
import { FlowFormRegistry, type FlowFormHandler, type FormAnswer } from '../flow-form';
import { readContext } from './goods-issue-v2.endpoint';
import { GOODS_ISSUE_V2_FLOW } from './goods-issue-v2.flow';
import { GoodsIssueV2FormService } from './goods-issue-v2.form.service';
import { MAX_LINES } from './goods-issue-v2.state';

/** The menu's form key for "Issue stock": the same key the menu row opens by. */
export const GOODS_ISSUE_MENU_FORM = 'goods_issue';

const EMPTY_REPLY = 'That issue had no items, so I did not make it. Open the menu and start again.';
const CHANGED_REPLY = 'Something on that issue is no longer available, so I did not make it. Open the menu and start again.';

/**
 * Takes the finished live goods issue form and makes the approval draft in the chat. What is made comes from the issue the server
 * held in the form's session, never from what the phone sent with "Create draft" (which is nothing but the finish): the store must
 * still be one this person may use and every product must still be active for the company. Then it is the same goods issue draft as
 * a typed list or a photo makes: the same review, the chat edits and the approval, which is what posts it and lowers the stock.
 */
@Injectable()
export class GoodsIssueV2AnswerHandler implements FlowFormHandler, OnModuleInit {
  readonly key = GOODS_ISSUE_V2_FLOW;

  constructor(
    private readonly prisma: PrismaService,
    private readonly typed: TypedReadingService,
    private readonly drafts: ReadingDraftService,
    private readonly form: GoodsIssueV2FormService,
    private readonly forms: FlowFormRegistry,
  ) {}

  onModuleInit(): void {
    this.forms.register(this);
    this.forms.registerOpener(GOODS_ISSUE_MENU_FORM, ({ link, user, conversationId }) => this.form.open(link, user, conversationId));
  }

  async handle({ conversation, session, user }: FormAnswer): Promise<OutboundReply> {
    // The permission and the module are checked now, not when the form was sent.
    if (!(await this.form.mayCreate(user))) return { body: '⛔ Your account may not issue stock.' };
    const { issue, lines } = readContext(session.context);
    if (!issue || lines.length === 0 || lines.length > MAX_LINES) return { body: EMPTY_REPLY };

    const companyId = user.companyId!;
    if (!accessibleShopIds(user).includes(issue.warehouseId)) return { body: 'That store is not one you can use. Open the menu and start again.' };
    const shop = await this.prisma.shop.findFirst({ where: { id: issue.warehouseId, isActive: true }, select: { id: true } });
    if (!shop) return { body: CHANGED_REPLY };
    const productIds = [...new Set(lines.map((l) => l.productId))];
    const products = await this.prisma.product.findMany({ where: { id: { in: productIds }, companyId, isActive: true, isSerialised: false }, select: { id: true, productCode: true } });
    const codeOf = new Map(products.map((p) => [p.id, p.productCode]));
    if (productIds.some((id) => !codeOf.has(id))) return { body: CHANGED_REPLY };

    const number = await this.typed.saveChosen({
      user,
      companyId,
      conversationId: conversation.id,
      action: 'goods_issue',
      lines: lines.map((l) => ({ name: l.label, code: codeOf.get(l.productId) ?? null, quantity: l.quantity, unit: l.uom, rate: null, productId: l.productId, label: l.label, uom: l.uom })),
      party: null,
      supplierId: null,
      date: null,
    });
    try {
      const task = await this.drafts.createFromReading(user, companyId, conversation.id, number, 'goods_issue', {
        shopId: issue.warehouseId,
        ...(issue.reason ? { remarks: issue.reason } : {}),
        // The type was asked on the form, so the chat does not ask it again.
        choices: { reason: issue.issueType },
      });
      const blocked = draftBlockers(task.payload as unknown as ReadingDraft).length > 0;
      return { body: task.summary ?? '', buttons: draftButtons(task.taskNumber, blocked), prompt: blocked ? `Task #${task.taskNumber} needs a fix first. What next?` : `Task #${task.taskNumber}: approve it?` };
    } catch (err) {
      // A refusal the person can act on (a permission, a module) is said; anything else is the dispatcher's to answer in a line.
      if (err instanceof Error && /may not|permission|not enabled|switched off/i.test(err.message)) return { body: `I couldn’t make that issue. ${err.message}` };
      throw err;
    }
  }
}
