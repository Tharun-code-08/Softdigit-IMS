import { ConflictException, ForbiddenException, Injectable } from '@nestjs/common';
import type { UserChannelLink } from '@prisma/client';
import { CatalogWriteToolsService } from '../ai/tools/write/catalog-write-tools.service';
import type { OutboundReply } from '../channels/channel-adapter.interface';
import { FillDraftFormService } from '../flows/fill-draft-form.service';
import { LinkService } from '../link/link.service';
import { DraftEditError, draftBlockers, type DraftEdit, type ReadingDraft } from '../reading/reading-draft';
import { ReadingDraftService, isReadingDraft } from '../reading/reading-draft.service';
import { AgentTaskService, type AgentTaskWithSteps } from '../tasks/agent-task.service';
import { CREATE_PRODUCT_TYPE, conditionEdits, nextChoice, offerChoices, parseTap, productEdits, typedNumber } from './draft-choices';

/** A reply whose buttons would act on a draft: the ones a missing detail replaces with its own. */
const DRAFT_BUTTON = /^(?:approve|fill) #(\d+)$/;

/** The supplier or customer typed as an answer ("Local Purchase", "Supplier: Anbu Milk"); null when the message is something else. */
function partyName(text: string, side: 'supplier' | 'customer'): string | null {
  const name = text.trim().replace(new RegExp(`^${side}(?:\\s*name)?\\s*(?:is|=|:|-)?\\s*`, 'i'), '').replace(/\s+/g, ' ').replace(/[.,]+$/, '');
  if (name.length < 2 || name.length > 80 || text.includes('\n') || /[?？]|\d{3,}/.test(name)) return null;
  // Words that ask for something are for the assistant, not a name.
  return /^(?:hi|hello|help|menu|do|make|create|add|remove|change|show|send|what|how|who|stock|sales|today|draft|yes|ok)\b/i.test(name) ? null : name;
}

/** Taps and typed numbers that fill a waiting draft, answered in code with no AI call. */
@Injectable()
export class DraftChoiceService {
  constructor(
    private readonly links: LinkService,
    private readonly tasks: AgentTaskService,
    private readonly drafts: ReadingDraftService,
    private readonly catalog: CatalogWriteToolsService,
    private readonly forms: FillDraftFormService,
  ) {}

  /** The reply, with the waiting draft's next question in place of Approve or Fill in while something is missing. */
  async offer(conversationId: string, reply: OutboundReply): Promise<OutboundReply> {
    const named = reply.buttons?.map((b) => DRAFT_BUTTON.exec(b.id)?.[1]).find(Boolean);
    if (!named) return reply;
    const task = await this.tasks.findPending(conversationId);
    if (!task || task.taskNumber !== Number(named)) return reply;
    return this.decorate(reply, task);
  }

  /** Null when the message is neither a tap on a choice nor the number the draft asked for. */
  async handle(link: UserChannelLink, conversationId: string, text: string, pending: AgentTaskWithSteps | null): Promise<OutboundReply | null> {
    const tap = parseTap(text);
    if (tap) {
      if (!pending || pending.taskNumber !== tap.task) return { body: `Task #${tap.task} is not waiting any more.` };
      if (tap.kind === 'more') return this.decorate({ body: pending.summary ?? '' }, pending, tap.page);
      return this.fill(link, conversationId, pending, tap.field, tap.value);
    }
    const next = pending ? nextChoice(pending) : null;
    if (pending && next?.choice.kind === 'name') {
      const name = partyName(text, next.choice.field);
      return name ? this.fill(link, conversationId, pending, next.choice.field, name) : null;
    }
    if (!pending || next?.choice.kind !== 'type') return null;
    const value = typedNumber(text, next.choice.field);
    if (value === null) return null;
    return this.fill(link, conversationId, pending, next.choice.field, value, next.choice.line);
  }

  private decorate(reply: OutboundReply, task: AgentTaskWithSteps, page = 0): OutboundReply {
    return offerChoices(reply, task, { formAvailable: this.forms.isAvailable(task.companyId), page });
  }

  private async fill(link: UserChannelLink, conversationId: string, task: AgentTaskWithSteps, field: string, value: string | number, line?: number): Promise<OutboundReply> {
    const user = await this.links.buildRequestUser(link);
    if (!user) return { body: 'Your account is not active. Please contact your administrator.' };
    try {
      if (task.type === CREATE_PRODUCT_TYPE) await this.catalog.fillProductDraft(user, task, field, value);
      else {
        if (!isReadingDraft(task.payload)) return { body: 'That cannot be changed here.' };
        const draft = task.payload as unknown as ReadingDraft;
        const edits: DraftEdit[] = field === 'condition' ? conditionEdits(draft, String(value)) : field === 'product' ? productEdits(draft, String(value)) : [line === undefined ? { op: 'header', field: field as 'location' | 'supplier' | 'customer', value: String(value) } : { op: 'set', line, field: field as 'quantity', value }];
        await this.drafts.edit(user, task, edits, draft.version);
      }
    } catch (err) {
      if (err instanceof DraftEditError) return this.decorate({ body: `${err.message} Nothing was changed.` }, task);
      if (err instanceof ConflictException) return { body: 'That draft changed in the meantime. Tap your choice again.' };
      if (err instanceof ForbiddenException) return { body: 'You are not allowed to do that.' };
      throw err;
    }
    const after = await this.tasks.findPending(conversationId);
    if (!after) return { body: 'That draft is not waiting any more.' };
    const reply: OutboundReply = { body: after.summary ?? '' };
    const asked = this.decorate(reply, after);
    if (asked !== reply) return asked;
    const blocked = isReadingDraft(after.payload) && draftBlockers(after.payload as unknown as ReadingDraft).length > 0;
    const n = after.taskNumber;
    const cancel = { id: `cancel #${n}`, title: '❌ Cancel' };
    if (blocked) return { ...reply, buttons: [{ id: `fill #${n}`, title: '📝 Fill in' }, { id: `edit #${n}`, title: '✏️ Edit' }, cancel], prompt: `Task #${n}: what next?` };
    return { ...reply, buttons: [{ id: `approve #${n}`, title: '✅ Approve' }, cancel], prompt: `Task #${n}: approve it?` };
  }
}
