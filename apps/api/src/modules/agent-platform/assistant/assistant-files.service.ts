import { HttpException, Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { AgentTaskStatus, ImportDomain, ImportStatus, type ImportJob } from '@prisma/client';
import { PrismaService } from '@/prisma/prisma.service';
import type { RequestUser } from '@/common/types/request-user';
import { DataImportService } from '@/modules/data-import/data-import.service';
import { validateMapping, type ColumnMapping } from '@/modules/data-import/column-mapping';
import { detectKind, FileRejectedError, parseSpreadsheet } from '@/modules/data-import/file-inspection';
import { domainHint, guessImportDomain, type DomainFit } from '@/modules/data-import/import-domain-guess';
import { IMPORT_DOMAIN_LIST, IMPORT_DOMAINS } from '@/modules/data-import/import-domains';
import { CANCELLABLE_STATUSES, COMPLETED_STATUSES } from '@/modules/data-import/import-state';
import { AgentTaskService } from '../tasks/agent-task.service';
import { TaskExecutorService } from '../tasks/task-executor.service';
import { InAppDraftsService, toCard, type DraftCard } from './in-app-drafts.service';

/** The draft an attached spreadsheet becomes: approving it confirms the import. */
export const IMPORT_FILE_TASK = 'data_import.confirm';

/** Rows read to tell what a file is; the import itself reads the whole file. */
const DETECT_ROWS = 60;
/** How long one request waits for the rows to be checked before answering "still checking". */
const CHECK_WAIT_MS = 15_000;
const CHECK_POLL_MS = 400;
/** Problems quoted on the card; the rest are in Data import. */
const QUOTED_ISSUES = 3;

/** What the panel shows for an attached file. */
export type FileReply = {
  /** draft: a card waits for Approve. checking: ask again with GET /assistant/files/:importId. problem: nothing to approve. */
  status: 'draft' | 'checking' | 'problem';
  reply: string;
  importId?: string;
  draft?: DraftCard | null;
  /** A page in the app with the full picture (the import, or Data import). */
  link?: string;
};

type ImportPayload = { importId: string; domain: ImportDomain; fileName: string; skipInvalidRows: boolean; rows: number };

/** "40 products", "1 supplier". */
const NOUNS: Record<ImportDomain, [string, string]> = {
  PRODUCTS: ['product', 'products'],
  SUPPLIERS: ['supplier', 'suppliers'],
  CUSTOMERS: ['customer', 'customers'],
  OPENING_STOCK: ['opening stock line', 'opening stock lines'],
  OPENING_BALANCES: ['opening balance', 'opening balances'],
};
export const count = (n: number, domain: ImportDomain) => `${n} ${NOUNS[domain][n === 1 ? 0 : 1]}`;
const rowsWord = (n: number) => `${n} ${n === 1 ? 'row' : 'rows'}`;
const label = (domain: ImportDomain) => IMPORT_DOMAINS[domain].label.toLowerCase();

const has = (user: RequestUser, permission: string) => user.permissions.includes('*') || user.permissions.includes(permission);

/** The message of an API error, for a reply in plain words. */
function errorText(err: unknown): string | null {
  if (err instanceof FileRejectedError) return err.message;
  if (err instanceof HttpException) {
    const body = err.getResponse();
    if (typeof body === 'string') return body;
    const message = (body as { message?: unknown }).message;
    return typeof message === 'string' ? message : Array.isArray(message) ? String(message[0]) : err.message;
  }
  return null;
}

/**
 * Spreadsheets attached in the assistant panel (AI-2). The file goes through the Data import pipeline unchanged
 * (inspection, quotas, staging, validation, audit, rollback); this service only decides which import it is,
 * accepts the suggested column mapping, waits for the rows to be checked, and turns the result into a draft card.
 * Approving the card confirms the import as the approving user (DataImportService.confirm re-checks the
 * permission and the plan); cancelling it cancels the import.
 *
 * Telling what a file holds is done from its column names, not by the AI model: it is predictable and costs nothing.
 */
@Injectable()
export class AssistantFilesService implements OnModuleInit {
  private readonly logger = new Logger(AssistantFilesService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly imports: DataImportService,
    private readonly tasks: AgentTaskService,
    private readonly executor: TaskExecutorService,
    private readonly drafts: InAppDraftsService,
  ) {}

  onModuleInit(): void {
    this.executor.registerRunner({
      name: IMPORT_FILE_TASK,
      run: async (user, payload) => {
        const p = payload as unknown as ImportPayload;
        if (!has(user, 'data_import:write')) throw new Error('your account can no longer import data (data_import:write)');
        try {
          return await this.imports.confirm(user, p.importId, { skipInvalidRows: p.skipInvalidRows });
        } catch (err) {
          throw new Error(errorText(err) ?? (err instanceof Error ? err.message : String(err)), { cause: err });
        }
      },
      verify: (result) => {
        const status = (result as { status?: ImportStatus }).status;
        if (!status || !([ImportStatus.IMPORTING, ...COMPLETED_STATUSES] as ImportStatus[]).includes(status)) {
          throw new Error('the import did not start');
        }
      },
      describe: (result) => {
        const job = result as { domain: ImportDomain; fileName: string; counts: { valid: number } };
        return `Adding ${count(job.counts.valid, job.domain)} from ${job.fileName} now. It takes a moment; you can follow it, and undo it if needed, in Data import.`;
      },
    });
  }

  /** Import types this user may run (the service checks again, with the company's modules). */
  allowedDomains(user: RequestUser): ImportDomain[] {
    if (!has(user, 'data_import:write')) return [];
    return IMPORT_DOMAIN_LIST.filter((d) => has(user, d.permission)).map((d) => d.domain);
  }

  /** An attached file: work out what it is, start the import, and answer with a draft card or the reason there is none. */
  /**
   * `conversationId`: where the draft goes. The app panel uses the user's in-app conversation (the default); WhatsApp
   * passes its own conversation, so the Approve / Cancel buttons there decide it (AI-5).
   */
  async receive(user: RequestUser, file: Express.Multer.File, message: string | undefined, idempotencyKey: string, conversationId?: string): Promise<FileReply> {
    const allowed = this.allowedDomains(user);
    if (!allowed.length) {
      return { status: 'problem', reply: 'Your account can’t import data. Ask the owner of your company to give you the Data import permission.' };
    }

    let sheets;
    try {
      sheets = parseSpreadsheet(detectKind(file.originalname, file.mimetype, file.buffer), file.buffer, DETECT_ROWS);
    } catch (err) {
      const text = errorText(err);
      if (text) return { status: 'problem', reply: text };
      throw err;
    }

    const hint = domainHint(message);
    const guess = guessImportDomain(sheets, allowed, hint && allowed.includes(hint) ? hint : null);
    if (guess.kind === 'ambiguous') {
      const names = guess.domains.map(label);
      return {
        status: 'problem',
        reply: `This file could be ${names.slice(0, -1).join(', ')} or ${names[names.length - 1]}. Attach it again and say which, for example “these are my ${names[0]}”.`,
      };
    }
    if (guess.kind === 'none') return { status: 'problem', reply: this.noFitReply(guess.closest, hint), link: '/imports' };

    await this.releaseAbandoned(user);
    const fit = guess.fit;
    let job;
    try {
      const uploaded = await this.imports.upload(user, { domain: fit.domain, idempotencyKey, defaultShopId: user.shopId ?? null, effectiveDate: null, file });
      if ('stagingError' in uploaded && uploaded.stagingError) {
        return { status: 'problem', reply: errorText(new HttpException(uploaded.stagingError as object, 422)) ?? 'The sheet could not be read.', importId: uploaded.id };
      }
      // A workbook with several sheets waits for a choice: take the sheet that fitted.
      job = uploaded.status === ImportStatus.UPLOADED ? await this.imports.selectSheet(user, uploaded.id, { sheetName: fit.sheetName, headerRow: fit.headerRow }) : uploaded;
    } catch (err) {
      const text = errorText(err);
      if (text) return { status: 'problem', reply: text };
      throw err;
    }
    // A retry of the same upload: carry on from wherever it got to.
    if (job.status !== ImportStatus.MAPPING_REQUIRED) return this.progress(user, job.id, conversationId);

    const mapping = (job.mapping ?? {}) as ColumnMapping;
    const headers = (job.headers ?? []) as string[];
    const problems = validateMapping(fit.domain, mapping, headers, []);
    if (problems.length) {
      return {
        status: 'problem',
        reply: `I couldn’t match every column of ${job.fileName}: ${problems.map((p) => p.message).join('; ')}. Open the import to choose the columns yourself.`,
        importId: job.id,
        link: `/imports/${job.id}`,
      };
    }
    try {
      await this.imports.saveMapping(user, job.id, { mapping });
    } catch (err) {
      const text = errorText(err);
      if (text) return { status: 'problem', reply: `${text}. Open the import to fix the columns.`, importId: job.id, link: `/imports/${job.id}` };
      throw err;
    }
    return this.progress(user, job.id, conversationId);
  }

  /** Where an attached file's import is: still being checked, a draft card, or why there is nothing to approve. */
  async progress(user: RequestUser, importId: string, conversationId?: string): Promise<FileReply> {
    let job = await this.imports.findOwned(user, importId);
    const deadline = Date.now() + CHECK_WAIT_MS;
    while (job.status === ImportStatus.VALIDATING && Date.now() < deadline) {
      await new Promise((resolve) => setTimeout(resolve, CHECK_POLL_MS));
      job = await this.imports.findOwned(user, importId);
    }
    const link = `/imports/${job.id}`;
    switch (job.status) {
      case ImportStatus.VALIDATING:
        return { status: 'checking', reply: `Checking the ${rowsWord(job.totalRows)} of ${job.fileName}…`, importId: job.id };
      case ImportStatus.READY_TO_IMPORT:
      case ImportStatus.VALIDATION_FAILED:
        return this.draftFor(user, job, conversationId);
      case ImportStatus.MAPPING_REQUIRED:
        return { status: 'problem', reply: `${job.fileName} needs its columns chosen before it can be checked.`, importId: job.id, link };
      case ImportStatus.IMPORTING:
      case ImportStatus.COMPLETED:
      case ImportStatus.COMPLETED_WITH_WARNINGS:
        return { status: 'problem', reply: `${job.fileName} has already been confirmed.`, importId: job.id, link };
      case ImportStatus.CANCELLED:
        return { status: 'problem', reply: `The import of ${job.fileName} was cancelled. Attach the file again to start over.`, importId: job.id };
      default:
        return { status: 'problem', reply: `The rows of ${job.fileName} could not be checked${job.errorMessage ? `: ${job.errorMessage}` : ''}.`, importId: job.id, link };
    }
  }

  /** The checked import as a draft card, made once per import; or why it cannot be imported. */
  private async draftFor(user: RequestUser, job: ImportJob, conversationId?: string): Promise<FileReply> {
    const definition = IMPORT_DOMAINS[job.domain];
    const bad = job.invalidRows + job.duplicateRows;
    const link = `/imports/${job.id}`;
    const issues = bad || job.criticalCount ? await this.topIssues(user, job.id) : [];
    const blocked = job.validRows === 0 || job.criticalCount > 0 || (definition.strict && bad > 0);
    if (blocked) {
      const why =
        job.validRows === 0
          ? `None of the ${rowsWord(job.totalRows)} in ${job.fileName} can be added.`
          : job.criticalCount > 0
            ? `${job.fileName} has a problem that stops the whole import.`
            : `${definition.label} are added all together or not at all, and ${rowsWord(bad)} of ${job.fileName} ${bad === 1 ? 'has' : 'have'} problems.`;
      // Nothing to approve: free the import slot so the fixed file can be attached straight away.
      await this.imports.cancel(user, job.id).catch(() => undefined);
      return { status: 'problem', reply: [why, ...issues, 'Fix the file and attach it again.'].join('\n'), importId: job.id };
    }

    const lines = [`Add ${count(job.validRows, job.domain)} from ${job.fileName}.`];
    if (bad) lines.push(`${rowsWord(bad)} ${bad === 1 ? 'has' : 'have'} problems and will be left out:`, ...issues);
    if (job.warningCount) lines.push(`${job.warningCount === 1 ? 'There is 1 warning' : `There are ${job.warningCount} warnings`} to look at in Data import.`);
    const payload: ImportPayload = { importId: job.id, domain: job.domain, fileName: job.fileName, skipInvalidRows: bad > 0, rows: job.validRows };
    const task = await this.tasks.createDraftOnce(
      {
        companyId: job.companyId,
        conversationId: conversationId ?? (await this.drafts.conversationFor(user)),
        requestedById: user.id,
        type: IMPORT_FILE_TASK,
        payload: payload as unknown as Record<string, unknown>,
        summary: lines.join('\n'),
        steps: [IMPORT_FILE_TASK],
      },
      `import:${job.id}`,
    );
    const card = toCard(task);
    if (task.status !== AgentTaskStatus.WAITING_APPROVAL) {
      return { status: 'problem', reply: `The draft for ${job.fileName} was already ${task.status === AgentTaskStatus.CANCELLED ? 'cancelled' : 'decided'}.`, importId: job.id, draft: card, link };
    }
    return { status: 'draft', reply: card.summary, importId: job.id, draft: card, link };
  }

  private async topIssues(user: RequestUser, importId: string): Promise<string[]> {
    const { items, meta } = await this.imports.issues(user, importId, { take: QUOTED_ISSUES });
    const lines = items.map((i) => `• ${i.rowNumber ? `Row ${i.rowNumber}: ` : ''}${i.message}`);
    if (meta.hasMore) lines.push('• …and more in Data import.');
    return lines;
  }

  private noFitReply(closest: DomainFit | null, hint: ImportDomain | null): string {
    if (closest && closest.missing.length <= 3) {
      return `This looks like a list of ${label(closest.domain)}, but it has no column for ${closest.missing.join(', ')}. Add ${closest.missing.length === 1 ? 'that column' : 'those columns'} and attach it again, or use Data import to choose the columns yourself.`;
    }
    const kinds = hint ? label(hint) : 'products, suppliers, customers, opening stock or opening balances';
    return `I couldn’t tell what this file holds. I can add ${kinds} from a sheet with a header row, such as SKU, Item name, Category, Cost price, Selling price. Data import has sample files.`;
  }

  /**
   * Imports whose draft was cancelled or replaced but which still hold a slot against the plan's concurrent-import
   * limit: cancel them. Called before a new file and after a draft is cancelled.
   */
  async releaseAbandoned(user: RequestUser): Promise<void> {
    if (!user.companyId) return;
    // Across all the person's chats: a draft made in one chat replaces one left waiting in another.
    const linkId = await this.drafts.linkFor(user);
    const abandoned = await this.prisma.agentTask.findMany({
      where: { conversation: { userChannelLinkId: linkId }, requestedById: user.id, type: IMPORT_FILE_TASK, status: AgentTaskStatus.CANCELLED },
      orderBy: { createdAt: 'desc' },
      take: 20,
      select: { payload: true },
    });
    const ids = abandoned.map((t) => (t.payload as Partial<ImportPayload>).importId).filter((id): id is string => typeof id === 'string');
    if (!ids.length) return;
    const open = await this.prisma.importJob.findMany({
      where: { id: { in: ids }, companyId: user.companyId, status: { in: [...CANCELLABLE_STATUSES] } },
      select: { id: true },
    });
    for (const { id } of open) {
      await this.imports.cancel(user, id).catch((err) => this.logger.warn(`Could not release import ${id}: ${(err as Error).message}`));
    }
  }
}
