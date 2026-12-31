import { ConflictException, ForbiddenException, Injectable, Logger } from '@nestjs/common';
import type { Conversation, UserChannelLink } from '@prisma/client';
import { PrismaService } from '@/prisma/prisma.service';
import type { OutboundReply } from '../channels/channel-adapter.interface';
import { LinkService } from '../link/link.service';
import { draftButtons } from '../conversation/whatsapp-photos.service';
import { AgentTaskService, type AgentTaskWithSteps } from '../tasks/agent-task.service';
import { TaskFlowService } from '../tasks/task-flow.service';
import { EDIT_HELP, EDIT_WORD, parseCorrections, type CorrectionStep } from './draft-corrections';
import { DraftEditError, type DraftAction, type DraftEdit, type ReadingDraft } from './reading-draft';
import { ReadingDraftService, isReadingDraft } from './reading-draft.service';
import { parseChoice } from './photo-intent';
import { draftBlockers } from './reading-draft';
import { matchProduct, type ProductCandidate } from '@/common/matching/name-matching';
import { namedCorrection, openLineAnswer } from './draft-answers';

const RETRY_WORD = /^\s*retry\s*$/i;
/** A task that stopped with an error can be carried on for this long. */
const RETRY_WINDOW_MS = 24 * 60 * 60 * 1000;

/**
 * What a person can say on WhatsApp about a list draft without any AI call: choose products or PO for a reading,
 * tap Edit, correct a line in plain words ("3 qty 20", "remove 5"), or say "retry" for a task that stopped partway.
 * Returns null when the message is none of these, and the caller carries on as before (an AI turn or a reminder).
 */
@Injectable()
export class ListDraftChatService {
  private readonly logger = new Logger(ListDraftChatService.name);

  constructor(
    private readonly links: LinkService,
    private readonly tasks: AgentTaskService,
    private readonly taskFlow: TaskFlowService,
    private readonly drafts: ReadingDraftService,
    private readonly prisma: PrismaService,
  ) {}

  async handle(link: UserChannelLink, conversation: Conversation, text: string, pending: AgentTaskWithSteps | null): Promise<OutboundReply | null> {
    const choice = parseChoice(text);
    if (choice) return this.choose(link, conversation, choice.number, choice.action);

    if (RETRY_WORD.test(text) && !pending) return this.retry(link, conversation);

    if (!pending || !isReadingDraft(pending.payload)) return null;

    const edit = EDIT_WORD.exec(text);
    if (edit) {
      const named = edit[1] ? Number(edit[1]) : pending.taskNumber;
      if (named !== pending.taskNumber) return { body: `That list (#${named}) is not the one waiting now. Task #${pending.taskNumber} is.`, buttons: draftButtons(pending.taskNumber, this.blocked(pending)), prompt: `Task #${pending.taskNumber}: what next?` };
      return { body: EDIT_HELP, buttons: draftButtons(pending.taskNumber, this.blocked(pending)), prompt: 'Send a change, or tap a button.' };
    }

    const steps = parseCorrections(text, pending.payload.action) ?? namedCorrection(pending.payload, text) ?? (await this.answered(link.companyId, pending.payload, text));
    if (!steps) return null;
    return this.correct(link, pending, steps);
  }

  /** A product code or name (or several, one per line) answering the lines still open; nothing is loaded when none is. */
  private async answered(companyId: string, draft: ReadingDraft, text: string): Promise<DraftEdit[] | null> {
    if (!draft.lines.some((l) => !l.removed && !l.productId && !l.isNew)) return null;
    return openLineAnswer(draft, text, await this.catalogue(companyId));
  }

  private async catalogue(companyId: string): Promise<ProductCandidate[]> {
    const rows = await this.prisma.product.findMany({
      where: { companyId, isActive: true, isTemplate: false },
      select: { id: true, productCode: true, description: true, uom: true, barcodes: { select: { barcode: true } } },
      take: 20_000,
    });
    return rows.map((r) => ({ ...r, gstRate: 0, barcodes: r.barcodes.map((b) => b.barcode) }));
  }

  private blocked(task: AgentTaskWithSteps): boolean {
    return isReadingDraft(task.payload) && draftBlockers(task.payload).length > 0;
  }

  private async choose(link: UserChannelLink, conversation: Conversation, number: number, action: DraftAction): Promise<OutboundReply> {
    const user = await this.links.buildRequestUser(link);
    if (!user) return { body: 'Your account is not active. Please contact your administrator.' };
    try {
      const task = await this.drafts.createFromReading(user, link.companyId, conversation.id, number, action, {});
      return { body: task.summary ?? '', buttons: draftButtons(task.taskNumber, this.blocked(task)), prompt: this.blocked(task) ? `Task #${task.taskNumber} needs a fix first. What next?` : `Task #${task.taskNumber}: approve it?` };
    } catch (err) {
      this.logger.warn(`Could not draft from reading #${number} for link ${link.id}: ${(err as Error).message}`);
      return { body: `I couldn't make that list from photo reading #${number}. ${(err as Error).message}` };
    }
  }

  private async retry(link: UserChannelLink, conversation: Conversation): Promise<OutboundReply | null> {
    const stopped = await this.tasks.findStopped(conversation.id, new Date(Date.now() - RETRY_WINDOW_MS));
    if (!stopped) return { body: 'There is nothing to retry. Nothing has stopped partway in this chat.' };
    const user = await this.links.buildRequestUser(link);
    if (!user) return { body: 'Your account is not active. Please contact your administrator.' };
    return { body: (await this.taskFlow.retryAs(user, stopped)).reply };
  }

  private async correct(link: UserChannelLink, task: AgentTaskWithSteps, steps: CorrectionStep[]): Promise<OutboundReply> {
    const user = await this.links.buildRequestUser(link);
    if (!user) return { body: 'Your account is not active. Please contact your administrator.' };
    const draft = task.payload as unknown as ReadingDraft;
    try {
      const edits: DraftEdit[] = [];
      const notes: string[] = [];
      for (const step of steps) {
        if (step.op === 'condition_all') {
          for (const l of draft.lines.filter((x) => !x.removed)) edits.push({ op: 'set', line: l.index, field: 'condition', value: step.value });
          continue;
        }
        if (step.op !== 'name_is') {
          edits.push(step);
          continue;
        }
        const found = await this.productNamed(link.companyId, step.text);
        if (found) edits.push({ op: 'use_product', line: step.line, productId: found.id, label: found.label });
        else {
          edits.push({ op: 'set', line: step.line, field: 'name', value: step.text });
          notes.push(`“${step.text}” is not in your products yet.`);
        }
      }
      const out = await this.drafts.edit(user, task, edits, draft.version);
      const body = `${out.summary}${notes.length ? `\n\n${notes.join('\n')}` : ''}`;
      const blocked = out.blockers.length > 0;
      return { body, buttons: draftButtons(task.taskNumber, blocked), prompt: blocked ? `Task #${task.taskNumber} needs a fix first. What next?` : `Task #${task.taskNumber}: approve it?` };
    } catch (err) {
      const buttons = draftButtons(task.taskNumber, this.blocked(task));
      if (err instanceof DraftEditError) return { body: `${err.message} Nothing was changed.`, buttons, prompt: 'Send a change, or tap a button.' };
      if (err instanceof ConflictException) return { body: 'That list changed in the meantime. Send your change again.', buttons, prompt: 'Send a change, or tap a button.' };
      if (err instanceof ForbiddenException) return { body: 'You are not allowed to do that.', buttons, prompt: 'Send a change, or tap a button.' };
      throw err;
    }
  }

  /** The one product this name or code means, however it is spelt; null when none or several do. */
  private async productNamed(companyId: string, text: string): Promise<{ id: string; label: string } | null> {
    const products = await this.catalogue(companyId);
    const match = matchProduct({ name: text }, products, []);
    const pick = products.find((p) => p.id === (match.productId ?? match.onlyFit));
    return pick ? { id: pick.id, label: `${pick.description} (${pick.productCode})` } : null;
  }
}
