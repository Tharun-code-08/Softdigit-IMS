import { ForbiddenException, Injectable, Logger } from '@nestjs/common';
import type { Conversation, UserChannelLink } from '@prisma/client';
import { ToolRegistry } from '../ai/tools/tool-registry';
import { ToolRefusal } from '../ai/tools/tool-refusal';
import { LinkService } from '../link/link.service';
import { AiSettingsService } from '../settings/ai-settings.service';
import { AgentTaskService, type AgentTaskWithSteps } from '../tasks/agent-task.service';
import { parsePastedDocument, type PastedAction, type PastedDocument } from './pasted-document';
import { activeLines, draftTotal, type ReadingDraft } from './reading-draft';
import { TypedReadingService } from './typed-reading.service';

/** The tool a person must be allowed to use for each document: its permission and switches are the same whichever way it is drafted. */
const TOOL: Record<PastedAction, string> = { purchase_order: 'create_purchase_order', goods_receipt: 'create_goods_receipt', goods_issue: 'create_goods_issue', sales_order: 'create_sales_order' };
const rupees = (n: number) => `₹${n.toLocaleString('en-IN', { maximumFractionDigits: 2 })}`;

/** Drafts a pasted document in code (see `parsePastedDocument`), with no AI call and no AI cost. */
@Injectable()
export class PastedDocumentService {
  private readonly logger = new Logger(PastedDocumentService.name);

  constructor(
    private readonly links: LinkService,
    private readonly settings: AiSettingsService,
    private readonly registry: ToolRegistry,
    private readonly typed: TypedReadingService,
    private readonly tasks: AgentTaskService,
  ) {}

  /** The draft of a pasted document with the words that go above it; null when the message is not one, or cannot be drafted for this person. */
  async draft(link: UserChannelLink, conversation: Conversation, text: string): Promise<{ task: AgentTaskWithSteps; note: string } | null> {
    const document = parsePastedDocument(text);
    if (!document) return null;
    const user = await this.links.buildRequestUser(link);
    if (!user) return null;
    const { featureFlags } = await this.settings.forCompany(link.companyId);
    const tool = this.registry.get(TOOL[document.action]);
    if (!tool || !(await this.registry.offeredTo(user, featureFlags)).includes(tool)) return null;
    try {
      await this.typed.draftOpen({ user, companyId: link.companyId, conversationId: conversation.id, linkId: link.id }, document.action, {
        lines: document.lines,
        party: document.party,
        date: document.date,
        reason: document.purpose ?? undefined,
        remarks: document.charges.map((c) => `${c.label} ${rupees(c.amount)}`).join(', ') || undefined,
      });
    } catch (err) {
      if (!(err instanceof ToolRefusal) && !(err instanceof ForbiddenException)) throw err;
      this.logger.warn(`A pasted ${document.action} could not be drafted: ${err.message}`);
      return null;
    }
    const task = await this.tasks.findPending(conversation.id);
    return task ? { task, note: noteFor(document, task.payload as unknown as ReadingDraft) } : null;
  }
}

/** What the person should know beyond the draft itself. */
function noteFor(document: PastedDocument, draft: ReadingDraft): string {
  const notes = [`I read ${activeLines(draft).length} line${activeLines(draft).length === 1 ? '' : 's'} from your message. Please check:`];
  if (document.charges.length) notes.push(`ℹ️ ${document.charges.map((c) => `${c.label} ${rupees(c.amount)}`).join(', ')} is kept as a remark: it is not a product, so it is not in the total.`);
  const total = draftTotal(draft);
  const charges = document.charges.reduce((sum, c) => sum + c.amount, 0);
  if (document.total !== null && total > 0 && Math.abs(document.total - charges - total) > 1) notes.push(`ℹ️ Your message says ${rupees(document.total)}; these lines come to ${rupees(total)}.`);
  if (document.more) notes.push(`ℹ️ Your message has ${document.more + 1} documents. This is the first: approve it, then send the next one.`);
  return notes.join('\n');
}
