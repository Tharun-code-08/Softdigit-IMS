import { ConflictException, ForbiddenException, Injectable, OnModuleInit } from '@nestjs/common';
import { draftButtonsFor } from '../conversation/whatsapp-photos.service';
import type { OutboundReply } from '../channels/channel-adapter.interface';
import { editsForAnswers, missingFields, type FieldAnswer } from '../reading/missing-fields';
import { DraftEditError, draftBlockers, draftSummary, type ReadingDraft } from '../reading/reading-draft';
import { isReadingDraft, ReadingDraftService } from '../reading/reading-draft.service';
import { AgentTaskService } from '../tasks/agent-task.service';
import { FlowFormRegistry, SOMETHING_WRONG_REPLY, problemList, type FlowFormHandler, type FormAnswer } from './flow-form';
import { fieldKey, FillDraftFormService, OTHER_PARTY, type FillContext, type FillPrefill, type ShownField } from './fill-draft-form.service';
import { FILL_DRAFT_FLOW } from './fill-draft.flow';

const str = (v: unknown): string => (typeof v === 'string' ? v.trim() : typeof v === 'number' && Number.isFinite(v) ? String(v) : '');

/**
 * Takes a filled-in "Missing details" form and changes the draft it was for. The draft must still be the one waiting in this chat, at
 * the version the form was made for: an older form never changes a draft that moved on (a fresh form is sent instead). The answers
 * become the same named edits the chat corrections make, applied by the same service with the same checks; nothing is approved
 * here, and the person sees the draft again with Approve when nothing is missing any more.
 */
@Injectable()
export class FillDraftAnswerHandler implements FlowFormHandler, OnModuleInit {
  readonly key = FILL_DRAFT_FLOW;

  constructor(
    private readonly tasks: AgentTaskService,
    private readonly drafts: ReadingDraftService,
    private readonly form: FillDraftFormService,
    private readonly forms: FlowFormRegistry,
  ) {}

  onModuleInit(): void {
    this.forms.register(this);
  }

  async handle({ link, conversation, session, answer, user }: FormAnswer): Promise<OutboundReply> {
    const context = (session.context ?? null) as FillContext | null;
    if (!context?.taskId || !Array.isArray(context.shown)) return { body: SOMETHING_WRONG_REPLY };
    const task = await this.tasks.findPending(conversation.id);
    if (!task || task.id !== context.taskId || !isReadingDraft(task.payload)) return { body: `Task #${context.taskNumber} is no longer waiting, so nothing was changed.` };
    const draft = task.payload as unknown as ReadingDraft;
    if (draft.version !== context.version) return this.form.open(link, user, conversation.id, task, {}, 'The list changed after that form was sent, so nothing was changed. Here is what it still needs.');

    const canCreate = user.permissions.includes('product:write');
    const answers = context.shown.map((s) => this.answerFor(s, answer));
    const prefill = this.keep(context.shown, answer);
    const fields = context.shown.map((s) => s.field);
    const { edits, problems } = editsForAnswers(fields, answers);
    if (problems.length) return this.form.open(link, user, conversation.id, task, prefill, `I couldn’t use the form:\n${problemList(problems)}`);
    if (edits.length === 0) return this.show(task.taskNumber, draft, `Nothing was changed.\n\n${draftSummary(draft)}`, canCreate);

    try {
      const out = await this.drafts.edit(user, task, edits, context.version);
      return this.show(task.taskNumber, out.draft, out.summary, canCreate);
    } catch (err) {
      if (err instanceof DraftEditError) return this.form.open(link, user, conversation.id, task, prefill, `I couldn’t use the form: ${err.message}`);
      if (err instanceof ConflictException) return this.form.open(link, user, conversation.id, task, {}, 'The list changed in the meantime, so nothing was changed. Here is what it still needs.');
      if (err instanceof ForbiddenException) return { body: 'You are not allowed to make that change. Nothing was changed.' };
      throw err;
    }
  }

  /** The draft as it now is: Approve when nothing blocks it, Fill in again when a field can still fix something. */
  private show(taskNumber: number, draft: ReadingDraft, summary: string, canCreateProducts: boolean): OutboundReply {
    const blocked = draftBlockers(draft).length > 0;
    const fillable = blocked && missingFields(draft, { canCreateProducts }).length > 0;
    const more = fillable ? '\n\nA few details are still missing: tap *Fill in*.' : '';
    return { body: `${summary}${more}`, buttons: draftButtonsFor(taskNumber, draft), prompt: blocked ? `Task #${taskNumber} needs a fix first. What next?` : `Task #${taskNumber}: approve it?` };
  }

  /** What the person gave for one field. A person picked from the list is their stored name; "new" takes the name typed. */
  private answerFor(shown: ShownField, answer: Record<string, unknown>): FieldAnswer {
    if (shown.field.kind !== 'party') return str(answer[shown.slot]);
    const picked = str(answer[shown.slot]);
    if (shown.parties && picked && picked !== OTHER_PARTY) return shown.parties[picked];
    return shown.otherSlot ? str(answer[shown.otherSlot]) : undefined;
  }

  private keep(shown: ShownField[], answer: Record<string, unknown>): FillPrefill {
    const out: FillPrefill = {};
    for (const s of shown) {
      const v = str(answer[s.slot]);
      if (v) out[fieldKey(s.field)] = v;
      if (s.otherSlot && s.otherSlot !== s.slot) {
        const other = str(answer[s.otherSlot]);
        if (other) out[`${fieldKey(s.field)}:other`] = other;
      }
    }
    return out;
  }
}
