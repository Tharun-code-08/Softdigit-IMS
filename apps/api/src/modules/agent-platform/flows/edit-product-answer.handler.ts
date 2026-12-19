import { Injectable, NotFoundException, OnModuleInit } from '@nestjs/common';
import { ProductsService } from '@/modules/products/products.service';
import type { AgentToolContext } from '../ai/tools/tool-registry';
import { CatalogWriteToolsService } from '../ai/tools/write/catalog-write-tools.service';
import type { OutboundReply } from '../channels/channel-adapter.interface';
import { EditProductFormService } from './edit-product-form.service';
import { checkEditProductAnswer, diffFromBefore, type EditContext, type EditPrefill } from './edit-product-answer';
import { EDIT_PRODUCT_FLOW } from './edit-product.flow';
import { approvalReply, FlowFormRegistry, problemList, SOMETHING_WRONG_REPLY, type FlowFormHandler, type FormAnswer } from './flow-form';

/**
 * Takes a finished "Edit product" form and turns it into an update draft the person approves in the chat. The product is the one
 * in the session, never one named by the form. The answer is measured from what the person was shown, so only what they changed
 * becomes part of the draft, and a change somebody else made in the meantime is not undone. Nothing is changed until Approve.
 */
@Injectable()
export class EditProductAnswerHandler implements FlowFormHandler, OnModuleInit {
  readonly key = EDIT_PRODUCT_FLOW;

  constructor(
    private readonly products: ProductsService,
    private readonly catalog: CatalogWriteToolsService,
    private readonly form: EditProductFormService,
    private readonly forms: FlowFormRegistry,
  ) {}

  onModuleInit(): void {
    this.forms.register(this);
  }

  async handle({ link, conversation, session, answer, user }: FormAnswer): Promise<OutboundReply> {
    // The permission and the module are checked now, not when the form was sent.
    if (!(await this.form.mayEdit(user))) return { body: '⛔ Your account may not edit products.' };
    const context = (session.context ?? null) as EditContext | null;
    if (!context?.productId || !context.before) return { body: SOMETHING_WRONG_REPLY };

    const checked = checkEditProductAnswer(answer, context);
    if (!checked.ok) return this.again(link, user, conversation.id, context.productId, checked.problems, checked.prefill);

    // The product as it is now, as this person: gone or not theirs is said, not guessed.
    let current;
    try {
      current = await this.products.get(user, context.productId);
    } catch (err) {
      if (err instanceof NotFoundException) return { body: 'I couldn’t find that product any more.' };
      throw err;
    }

    const { changes, notChanged } = diffFromBefore(checked.value, context.before);
    const notes = [...notChanged, ...this.changedMeanwhile(Object.keys(changes), context, this.form.before(current as never))];
    if (Object.keys(changes).length === 0) {
      const why = notes.length ? `\n\n${notes.join('\n')}` : '';
      return { body: `Nothing was changed: those are already the details of *${current.description}*.${why}` };
    }

    const ctx: AgentToolContext = Object.freeze({ user, companyId: user.companyId ?? undefined, conversationId: conversation.id, linkId: link.id });
    const result = (await this.catalog.draftUpdateProduct(ctx, { product_id: context.productId, ...changes })) as { task_number?: number; summary?: string; clarify?: string };
    if (!result.task_number || !result.summary) return { body: result.clarify ?? SOMETHING_WRONG_REPLY };
    return approvalReply(result.task_number, notes.length ? `${result.summary}\n\n${notes.join('\n')}` : result.summary);
  }

  /** A field the person changed that someone else had also changed since the form was opened: said, so it is not a surprise. */
  private changedMeanwhile(changed: string[], context: EditContext, now: ReturnType<EditProductFormService['before']>): string[] {
    const was = context.before;
    const field: Record<string, boolean> = {
      description: now.name !== was.name,
      category: now.category !== was.category,
      brand: now.brand !== was.brand,
      selling_price: now.sellingPrice !== was.sellingPrice,
      purchase_price: now.purchasePrice !== was.purchasePrice,
      gst_rate: now.gstRate !== was.gstRate,
      hsn_code: now.hsnCode !== was.hsnCode,
      is_active: now.active !== was.active,
    };
    const label: Record<string, string> = { description: 'name', category: 'category', brand: 'brand', selling_price: 'selling price', purchase_price: 'purchase price', gst_rate: 'GST rate', hsn_code: 'HSN code', is_active: 'status' };
    const names = changed.filter((c) => field[c]).map((c) => label[c]);
    return names.length ? [`⚠️ The ${names.join(' and ')} of this product changed since you opened the form. The draft above shows what it is now.`] : [];
  }

  private async again(link: FormAnswer['link'], user: FormAnswer['user'], conversationId: string, productId: string, problems: string[], prefill: EditPrefill): Promise<OutboundReply> {
    const list = problemList(problems);
    const reopened = await this.form.open(link, user, conversationId, productId, prefill);
    if (!reopened) return { body: `I couldn’t use the form:\n${list}\n\nPlease start again: type *edit product* and its name.` };
    return { ...reopened, body: `I couldn’t use the form:\n${list}\n\nHere it is again with your changes kept.` };
  }
}
