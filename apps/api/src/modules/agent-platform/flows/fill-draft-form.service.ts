import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { Prisma, UserChannelLink } from '@prisma/client';
import type { RequestUser } from '@/common/types/request-user';
import { PrismaService } from '@/prisma/prisma.service';
import type { OutboundReply } from '../channels/channel-adapter.interface';
import { ADD_NEW, CONDITION_CHOICES, KEEP, LEAVE_OUT, missingFields, type MissingField } from '../reading/missing-fields';
import { draftBlockers, type ReadingDraft } from '../reading/reading-draft';
import { isReadingDraft } from '../reading/reading-draft.service';
import { AgentTaskService, type AgentTaskWithSteps } from '../tasks/agent-task.service';
import { flowsOpenTo } from './flow-access';
import { FLOW_LIMITS, optionTitle } from './flow-json-limits';
import { FlowSessionService } from './flow-session.service';
import { CHOICE_SLOTS, choiceSlot, FIGURE_SLOTS, figureSlot, FILL_DRAFT_FLOW, FILL_DRAFT_SCREEN, NO_OPTIONS, TEXT_SLOTS, textSlot, type FillDraftData } from './fill-draft.flow';
import type { FlowOption } from './flow-json-builders';

const CTA = 'Fill in details';
export const OTHER_PARTY = '__other__';

/** A field as shown in the form: which slot holds it, and for a person, the slot for a new name and the names behind the ids offered. */
export type ShownField = { field: MissingField; slot: string; otherSlot?: string; parties?: Record<string, string> };

/** What the form's session remembers: the draft and its version when the form was sent, and what each slot means. */
export type FillContext = { taskId: string; taskNumber: number; version: number; shown: ShownField[] };

/** Values typed in an earlier round, by field, to start the form with after a problem. */
export type FillPrefill = Record<string, string>;

/** A stable name for a field, to carry an answer from one round to the next. */
export const fieldKey = (f: MissingField): string => (f.kind === 'party' ? `party:${f.side}` : f.kind === 'ask' ? `ask:${f.field}` : f.kind === 'figure' ? `figure:${f.line}:${f.field}` : `${f.kind}:${f.line}`);

const cut = (s: string, n: number) => (s.length <= n ? s : `${s.slice(0, n - 1).trimEnd()}…`);
const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

function figureLabel(draft: ReadingDraft, f: Extract<MissingField, { kind: 'figure' }>): string {
  const word = f.field === 'pack' ? 'in one' : f.field === 'quantity' ? (draft.action === 'stocktake' ? 'count' : 'quantity') : f.field === 'rate' ? (draft.action === 'purchase_order' ? 'rate' : 'price') : draft.action === 'price_change' ? 'new price' : 'sell price';
  return cut(`Line ${f.line} ${word}`, FLOW_LIMITS.label);
}

/**
 * The form's data for a draft's missing fields: each field in a slot of its kind, every other slot hidden. Fields that do not fit wait
 * for the next round. `parties` are the people the draft may be for (customers of its warehouse, or the company's suppliers).
 */
export function buildFillForm(draft: ReadingDraft, taskNumber: number, fields: MissingField[], parties: Array<{ id: string; name: string }>, prefill: FillPrefill = {}): { data: FillDraftData; shown: ShownField[]; deferred: number } {
  const data: FillDraftData = { intro: '' };
  for (let i = 1; i <= CHOICE_SLOTS; i += 1) Object.assign(data, { [`c${i}_text`]: '', [`c${i}_options`]: NO_OPTIONS, [`c${i}_show`]: false, [`c${i}_init`]: '' });
  for (let i = 1; i <= TEXT_SLOTS; i += 1) Object.assign(data, { [`t${i}_label`]: 'Name', [`t${i}_help`]: '', [`t${i}_show`]: false, [`t${i}_init`]: '' });
  for (let i = 1; i <= FIGURE_SLOTS; i += 1) Object.assign(data, { [`f${i}_label`]: 'Number', [`f${i}_help`]: '', [`f${i}_show`]: false, [`f${i}_init`]: '' });

  let choices = 0;
  let texts = 0;
  let figures = 0;
  const shown: ShownField[] = [];
  let deferred = 0;
  const offered = parties.slice(0, FLOW_LIMITS.options - 1);

  const choice = (body: string, options: FlowOption[], init: string): string | null => {
    if (choices >= CHOICE_SLOTS) return null;
    choices += 1;
    const ids = new Set(options.map((o) => o.id));
    Object.assign(data, { [`c${choices}_text`]: cut(body, 300), [`c${choices}_options`]: options.slice(0, FLOW_LIMITS.options), [`c${choices}_show`]: true, [`c${choices}_init`]: ids.has(init) ? init : '' });
    return choiceSlot(choices);
  };
  const textInput = (label: string, help: string, init: string): string | null => {
    if (texts >= TEXT_SLOTS) return null;
    texts += 1;
    Object.assign(data, { [`t${texts}_label`]: cut(label, FLOW_LIMITS.label), [`t${texts}_help`]: cut(help, FLOW_LIMITS.helperText), [`t${texts}_show`]: true, [`t${texts}_init`]: cut(init, 150) });
    return textSlot(texts);
  };

  for (const f of fields) {
    const key = fieldKey(f);
    const kept = prefill[key];
    switch (f.kind) {
      case 'party': {
        const side = f.side === 'customer' ? 'Customer' : 'Supplier';
        if (offered.length === 0 && !f.newAllowed) {
          // Nobody to choose from and no way to add one here: the summary says it.
          break;
        }
        if (offered.length === 0) {
          const slot = textInput(`${side} name`, f.why, kept ?? f.current ?? '');
          if (slot) shown.push({ field: f, slot, otherSlot: slot });
          else deferred += 1;
          break;
        }
        if (choices >= CHOICE_SLOTS || (f.newAllowed && texts >= TEXT_SLOTS)) {
          deferred += 1;
          break;
        }
        const options = [...offered.map((p) => ({ id: p.id, title: optionTitle(p.name) })), ...(f.newAllowed ? [{ id: OTHER_PARTY, title: `New ${f.side} (type below)` }] : [])];
        const named = offered.find((p) => p.name.toLowerCase() === (f.current ?? '').toLowerCase());
        const slot = choice(`${f.why}${f.newAllowed ? ` Choose from your ${f.side}s, or type a new one below.` : ''}`, options, kept ?? named?.id ?? '')!;
        const otherSlot = f.newAllowed ? textInput(`New ${f.side} name`, `Only if they are not in the list above`, prefill[`${key}:other`] ?? (named ? '' : (f.current ?? '')))! : undefined;
        shown.push({ field: f, slot, ...(otherSlot ? { otherSlot } : {}), parties: Object.fromEntries(offered.map((p) => [p.id, p.name])) });
        break;
      }
      case 'ask': {
        const slot = choice(f.question, f.options.map((o) => ({ id: o.id, title: optionTitle(o.label) })), kept ?? '');
        if (slot) shown.push({ field: f, slot });
        else deferred += 1;
        break;
      }
      case 'product': {
        const options = [...f.choices.map((c) => ({ id: c.id, title: optionTitle(c.label) })), ...(f.allowNew ? [{ id: ADD_NEW, title: 'Add as a new product' }] : []), { id: LEAVE_OUT, title: 'Leave it out' }];
        const what = f.choices.length ? 'Pick the right one' : 'None of your products is close';
        const slot = choice(`Line ${f.line}: “${cut(f.name, 60)}” is not in your products. ${what}${f.allowNew ? ', add it as a new product' : ''}, or leave it out.`, options, kept ?? '');
        if (slot) shown.push({ field: f, slot });
        else deferred += 1;
        break;
      }
      case 'leave_out': {
        const slot = choice(`Line ${f.line} (${cut(f.name, 60)}): ${f.why}.`, [{ id: LEAVE_OUT, title: 'Leave it out' }, { id: KEEP, title: 'Keep it (fix it in the app)' }], kept ?? LEAVE_OUT);
        if (slot) shown.push({ field: f, slot });
        else deferred += 1;
        break;
      }
      case 'condition': {
        const slot = choice(`Line ${f.line} (${cut(f.name, 60)}): ${f.why}`, CONDITION_CHOICES.map((c) => ({ id: c.id, title: optionTitle(c.label) })), kept ?? '');
        if (slot) shown.push({ field: f, slot });
        else deferred += 1;
        break;
      }
      case 'expiry': {
        const slot = textInput(`Line ${f.line} expiry`, `${cut(f.name, 40)}: like 12/2027`, kept ?? '');
        if (slot) shown.push({ field: f, slot });
        else deferred += 1;
        break;
      }
      case 'name': {
        const slot = textInput(`Line ${f.line} name`, f.why, kept ?? f.current);
        if (slot) shown.push({ field: f, slot });
        else deferred += 1;
        break;
      }
      case 'figure': {
        if (figures >= FIGURE_SLOTS) {
          deferred += 1;
          break;
        }
        figures += 1;
        Object.assign(data, { [`f${figures}_label`]: figureLabel(draft, f), [`f${figures}_help`]: cut(`${cut(f.name, 40)}: ${f.why}`, FLOW_LIMITS.helperText), [`f${figures}_show`]: true, [`f${figures}_init`]: kept ?? (f.current !== null ? String(f.current) : '') });
        shown.push({ field: f, slot: figureSlot(figures) });
        break;
      }
    }
  }
  const more = deferred ? ` ${plural(deferred, 'more comes', 'more come')} after this.` : '';
  data.intro = `${plural(shown.length, 'detail is', 'details are')} missing from task #${taskNumber}. Fill ${shown.length === 1 ? 'it' : 'them'} in and save.${more}`;
  return { data, shown, deferred };
}

/** What to type instead, when the form cannot be sent: each missing thing with the words that fix it. */
export function typedHelp(taskNumber: number, fields: MissingField[]): string {
  const lines = fields.slice(0, 12).map((f) => {
    if (f.kind === 'party') return `• ${f.why} Type *${f.side} <name>*`;
    if (f.kind === 'ask') return `• ${f.question} Tap *Edit*, or say which.`;
    if (f.kind === 'figure') return `• Line ${f.line} (${cut(f.name, 30)}): ${f.why}. Type *${f.line} ${f.field === 'pack' ? 'pack' : f.field === 'quantity' ? 'qty' : f.field === 'rate' ? 'rate' : 'selling'} <number>*`;
    if (f.kind === 'product') return `• Line ${f.line} (${cut(f.name, 30)}) is not in your products. Type *line ${f.line} is <product name>*, or *remove ${f.line}*`;
    if (f.kind === 'condition') return `• Line ${f.line} (${cut(f.name, 30)}): ${f.why} Type *${f.line} good*, *${f.line} damaged*, *${f.line} expired* or *${f.line} opened* (or *all good*)`;
    if (f.kind === 'expiry') return `• Line ${f.line} (${cut(f.name, 30)}): ${f.why}. Type *${f.line} expiry 12/2027*`;
    if (f.kind === 'leave_out') return `• Line ${f.line} (${cut(f.name, 30)}): ${f.why}. Type *remove ${f.line}*`;
    return `• Line ${f.line}: ${f.why}. Type *line ${f.line} is <product name>*`;
  });
  const more = fields.length > 12 ? `\n…and ${fields.length - 12} more.` : '';
  return `Task #${taskNumber} still needs:\n${lines.join('\n')}${more}\n\nSend several on separate lines.`;
}

/**
 * Opens the "Missing details" form for the draft waiting in a chat: only what that draft still needs. The draft is read now; the form
 * remembers its version, so an answer to an older form never changes a draft that moved on. Without the Flow set up, it says what to
 * type instead.
 */
@Injectable()
export class FillDraftFormService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly tasks: AgentTaskService,
    private readonly sessions: FlowSessionService,
    private readonly config: ConfigService,
  ) {}

  /** The form is sent only when its Flow has been published, its id is set, and the workspace is one the forms are offered to. */
  isAvailable(companyId: string): boolean {
    return Boolean(this.flowId()) && flowsOpenTo(this.config, companyId);
  }

  private flowId(): string {
    return this.config.get<string>('WHATSAPP_FLOW_FILL_DRAFT_ID')?.trim() ?? '';
  }

  private mode(): 'draft' | 'published' {
    return this.config.get<string>('WHATSAPP_FLOWS_MODE')?.trim().toLowerCase() === 'draft' ? 'draft' : 'published';
  }

  /** "Fill in" tapped: the draft waiting in this chat (the one named, when a number is given). */
  async openForPending(link: UserChannelLink, user: RequestUser, conversationId: string, taskNumber?: number, prefill: FillPrefill = {}, note = ''): Promise<OutboundReply> {
    const task = await this.tasks.findPending(conversationId);
    if (!task || !isReadingDraft(task.payload)) return { body: 'Nothing is waiting to be filled in.' };
    if (taskNumber !== undefined && taskNumber !== task.taskNumber) return { body: `That list (#${taskNumber}) is not the one waiting now. Task #${task.taskNumber} is.` };
    return this.open(link, user, conversationId, task, prefill, note);
  }

  async open(link: UserChannelLink, user: RequestUser, conversationId: string, task: AgentTaskWithSteps, prefill: FillPrefill = {}, note = ''): Promise<OutboundReply> {
    const draft = task.payload as unknown as ReadingDraft;
    const fields = missingFields(draft, { canCreateProducts: user.permissions.includes('product:write') });
    const lead = note ? `${note}\n\n` : '';
    if (fields.length === 0) {
      const left = draftBlockers(draft);
      if (left.length === 0) return { body: `${lead}Nothing is missing: task #${task.taskNumber} can be approved.` };
      return { body: `${lead}Nothing on task #${task.taskNumber} can be filled in here:\n${left.map((b) => `• ${b.text}`).join('\n')}\n\nTap *Edit* to change the list, or *Cancel*.` };
    }
    if (!this.isAvailable(task.companyId)) return { body: `${lead}${typedHelp(task.taskNumber, fields)}` };

    const parties = await this.partiesFor(user, draft, fields);
    const { data, shown } = buildFillForm(draft, task.taskNumber, fields, parties, prefill);
    if (shown.length === 0) return { body: `${lead}${typedHelp(task.taskNumber, fields)}` };
    const context: FillContext = { taskId: task.id, taskNumber: task.taskNumber, version: draft.version, shown };
    const { token } = await this.sessions.open({ link, conversationId, flowKey: FILL_DRAFT_FLOW, context: context as unknown as Prisma.InputJsonValue });
    return { body: `${lead}${data.intro}`, flow: { flowKey: FILL_DRAFT_FLOW, flowId: this.flowId(), token, cta: CTA, screen: FILL_DRAFT_SCREEN, data: data as unknown as Record<string, unknown>, mode: this.mode() } };
  }

  /** The people a draft may be for, read as this person: customers of the draft's warehouse, or the company's suppliers. */
  private async partiesFor(user: RequestUser, draft: ReadingDraft, fields: MissingField[]): Promise<Array<{ id: string; name: string }>> {
    const party = fields.find((f): f is Extract<MissingField, { kind: 'party' }> => f.kind === 'party');
    if (!party || !user.companyId) return [];
    if (party.side === 'customer') {
      const rows = await this.prisma.customer.findMany({ where: { shopId: draft.shop.id, isActive: true, shop: { companyId: user.companyId } }, select: { id: true, customerName: true }, orderBy: { customerName: 'asc' }, take: FLOW_LIMITS.options - 1 });
      return rows.map((r) => ({ id: r.id, name: r.customerName }));
    }
    const rows = await this.prisma.supplier.findMany({ where: { companyId: user.companyId, isActive: true }, select: { id: true, supplierName: true }, orderBy: { supplierName: 'asc' }, take: FLOW_LIMITS.options - 1 });
    return rows.map((r) => ({ id: r.id, name: r.supplierName }));
  }
}
