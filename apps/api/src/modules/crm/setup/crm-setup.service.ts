import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { AuditAction, CrmSetupState, CrmStageKind, CrmStatusKind, Prisma, MembershipStatus } from '@prisma/client';
import type { RequestUser } from '../../../common/types/request-user';
import { requireCompanyId } from '../../../common/utils/shop-scope';
import { PrismaService } from '../../../prisma/prisma.service';
import { ModuleAccessService } from '../../../common/config/module-access.service';
import { AuditService } from '../../audit/audit.service';
import { assignableNode } from '../../crm-groups/crm-nodes';
import { preview, type Preview } from '../automations/automation-preview';
import { unknownValue } from '../automations/automation-values';
import { allSteps, stampAutomations, type Automation } from '../automations/automation.schema';
import type { Facts } from '../automations/automation-steps';
import { assignees, ruleFor } from '../leads/lead-assignment';
import { isQualified, openQuestions } from '../leads/lead-status';
import { mergePack, type Merged } from './pack-merge';
import { PACKS, packAt } from './packs';
import { changesBetween, type Names } from './setup-changes';
import { ownersProblem, withoutCallsOut } from './owner-automations';
import { mergeProblem, moveMerged, undoMerges, withStageMerged, type StageMerge } from './stage-merge';
import { FACT_STATUS, MOST_OWNER_FIELDS, STARTER_SETUP, changedKinds, changedStageKinds, changedTypes, crmSetupSchema, lostKeys, storedSetup, type CrmSetup, type OwnerMay } from './crm-setup.schema';
import { hiddenFor, shownSetup } from '../access/hidden-fields';
import { allowanceMonthStart } from '../../agent-platform/ai/usage/india-time';

type Db = Prisma.TransactionClient | PrismaService;
/** Many deals may move with a version. */
const LONG = { timeout: 60_000, maxWait: 10_000 };
export type LiveSetup = { version: number; document: CrmSetup; publishedAt: Date | null };
export type SampleLead = { shopId?: string | null; source?: string; city?: string; productGroup?: string; need?: string; budget?: string; neededBy?: string; answers?: Record<string, string> };

/** The parts of the document each everyday right covers. */
const PART_OF: Readonly<Record<OwnerMay, keyof CrmSetup>> = { statuses: 'statuses', sources: 'sources', fields: 'fields', assignment: 'assignment', questions: 'questions', scoring: 'scoring', dashboardBoxes: 'dashboardBoxes', automations: 'automations', customerMoney: 'customerMoney', cleanup: 'cleanup', loyalty: 'loyalty', visits: 'visits', service: 'service', moreFields: 'moreFields', checks: 'checks', pipelines: 'pipelines', lostReasons: 'lostReasons', dealRules: 'dealRules' };

@Injectable()
export class CrmSetupService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly modules: ModuleAccessService,
  ) {}

  /** The setup leads follow now: the newest published one, or the starter pack. */
  async live(companyId: string, db: Db = this.prisma): Promise<LiveSetup> {
    const row = await db.crmSetupVersion.findFirst({ where: { companyId, state: CrmSetupState.PUBLISHED }, orderBy: { version: 'desc' } });
    return row ? { version: row.version, document: storedSetup(row.document), publishedAt: row.publishedAt } : { version: 0, document: STARTER_SETUP, publishedAt: null };
  }

  /** What the shop's own pages need, with what this person may change. */
  async forUser(user: RequestUser) {
    const live = await this.live(requireCompanyId(user));
    const hidden = hiddenFor(live.document, user);
    return { ...live, document: shownSetup(live.document, hidden), hiddenFields: [...hidden], pageCards: live.document.layouts.find((one) => one.role === user.role)?.cards ?? null, mayChange: user.permissions.includes('crm_config:write') ? live.document.ownerMay : [] };
  }

  /** The owner's everyday changes: only the parts SoftDigit opened, live at once as a new version. */
  async changeByOwner(user: RequestUser, expectedVersion: number, patch: Partial<Record<keyof CrmSetup, unknown>>) {
    const companyId = requireCompanyId(user);
    const live = await this.live(companyId);
    if (live.version !== expectedVersion) throw changedMeanwhile();
    const open = live.document.ownerMay.map((may) => PART_OF[may]);
    const closed = Object.keys(patch).filter((part) => !open.includes(part as keyof CrmSetup));
    if (closed.length > 0) throw new ForbiddenException(`Ask SoftDigit to change: ${closed.join(', ')}`);
    const next = this.read({ ...live.document, ...patch });
    const calls = ownersProblem(live.document.automations, next.automations);
    if (calls) throw new ForbiddenException(calls);
    // What the pack brought is not the owner's doing.
    const packed = new Set(packAt(live.document.pack, live.document.packVersion).fields.map((one) => one.key));
    const own = (setup: CrmSetup) => setup.fields.filter((one) => !packed.has(one.key)).length;
    if (own(next) > Math.max(MOST_OWNER_FIELDS, own(live.document))) throw new BadRequestException(`You can add up to ${MOST_OWNER_FIELDS} fields. Ask SoftDigit for more`);
    await this.check(companyId, live.document, next);
    await this.assertEmptied(companyId, live.document, next);
    return this.publishVersion(companyId, live.version, next, user.id, 'Changed in CRM settings');
  }

  /** One stage becomes part of another, with its deals. The setup and the deals change together or not at all. */
  async mergeStage(user: RequestUser, expectedVersion: number, merge: StageMerge) {
    const { companyId, live } = await this.ownersPart(user, expectedVersion, 'pipelines');
    const problem = mergeProblem(live.document, merge);
    if (problem) throw new BadRequestException(problem);
    const next = this.read(withStageMerged(live.document, merge));
    await this.check(companyId, live.document, next);
    const name = (key: string) => next.pipelines.find((one) => one.key === merge.pipelineKey)!.stages.find((one) => one.key === key)!.name;
    return this.prisma.$transaction(async (tx) => {
      const { version } = await this.publishVersion(companyId, live.version, next, user.id, `"${name(merge.from)}" merged into "${name(merge.into)}"`, undefined, tx);
      return { version, moved: await moveMerged(tx, next, companyId, version, merge, user.id) };
    }, LONG);
  }

  /** The versions the owner can go back to, the newest first. */
  async versions(user: RequestUser) {
    const rows = await this.prisma.crmSetupVersion.findMany({ where: { companyId: requireCompanyId(user), state: CrmSetupState.PUBLISHED }, orderBy: { version: 'desc' }, take: 20, select: { version: true, publishedAt: true, reason: true, publishedById: true } });
    const people = new Map((await this.prisma.user.findMany({ where: { id: { in: rows.flatMap((row) => row.publishedById ?? []) } }, select: { id: true, name: true, email: true } })).map((one) => [one.id, one.name ?? one.email]));
    return rows.map(({ publishedById, ...row }) => ({ ...row, by: publishedById ? (people.get(publishedById) ?? null) : null }));
  }

  /** An older version again, as a new one: only the parts open to the owner. What SoftDigit set since stays. */
  async goBackByOwner(user: RequestUser, expectedVersion: number, to: number) {
    const { companyId, live } = await this.ownersPart(user, expectedVersion);
    if (to >= live.version) throw new BadRequestException('Choose an earlier version');
    const earlier = this.earlier(await this.published(companyId, to), live.document);
    const old = { ...earlier, automations: withoutCallsOut(earlier.automations, live.document.automations) };
    const next = this.read({ ...live.document, ...Object.fromEntries(live.document.ownerMay.map((may) => [PART_OF[may], old[PART_OF[may]]])) });
    await this.check(companyId, live.document, next);
    return this.prisma.$transaction(async (tx) => {
      const { version } = await this.publishVersion(companyId, live.version, next, user.id, `Back to version ${to}`, undefined, tx);
      const moved = live.document.ownerMay.includes('pipelines') ? await undoMerges(tx, next, companyId, to, user.id) : 0;
      // After the deals are back where they were: what then still stands in a stage that goes off is refused with everything.
      await this.assertEmptied(companyId, live.document, next, tx);
      return { version, moved };
    }, LONG);
  }

  private async ownersPart(user: RequestUser, expectedVersion: number, part?: OwnerMay) {
    const companyId = requireCompanyId(user);
    const live = await this.live(companyId);
    if (live.version !== expectedVersion) throw changedMeanwhile();
    if (part ? !live.document.ownerMay.includes(part) : live.document.ownerMay.length === 0) throw new ForbiddenException(`Ask SoftDigit to change: ${part ?? 'the CRM setup'}`);
    return { companyId, live };
  }

  /** The owner takes no stage away from under its deals: they would be out of sight. SoftDigit may, who looks after them. */
  private async assertEmptied(companyId: string, live: CrmSetup, next: CrmSetup, db: Db = this.prisma): Promise<void> {
    for (const pipeline of live.pipelines) {
      const now = next.pipelines.find((one) => one.key === pipeline.key);
      if (!now || !pipeline.active) continue;
      const standing = (more: Prisma.CrmDealWhereInput) => db.crmDeal.count({ where: { companyId, deletedAt: null, pipelineKey: pipeline.key, ...more } });
      const say = (deals: number) => (deals === 1 ? '1 deal stands' : `${deals} deals stand`);
      if (!now.active) {
        const deals = await standing({ stageKind: CrmStageKind.OPEN });
        if (deals > 0) throw new ConflictException({ code: 'PIPELINE_HAS_DEALS', message: `${say(deals)} open in "${pipeline.name}". Win or lose them first, then switch it off`, details: { deals } });
        continue;
      }
      for (const stage of pipeline.stages) {
        if (!stage.active || now.stages.find((one) => one.key === stage.key)?.active !== false) continue;
        const deals = await standing({ stageKey: stage.key });
        if (deals > 0) throw new ConflictException({ code: 'STAGE_HAS_DEALS', message: `${say(deals)} in "${stage.name}". Merge it into another stage instead of switching it off`, details: { pipelineKey: pipeline.key, stageKey: stage.key, deals } });
      }
    }
  }

  // ── Control Center ────────────────────────────────────────────────────────

  async overview(companyId: string) {
    const [live, draft, versions] = await Promise.all([
      this.live(companyId),
      this.prisma.crmSetupVersion.findFirst({ where: { companyId, state: CrmSetupState.DRAFT } }),
      this.prisma.crmSetupVersion.findMany({ where: { companyId, state: CrmSetupState.PUBLISHED }, orderBy: { version: 'desc' }, take: 20, select: { version: true, publishedAt: true, reason: true } }),
    ]);
    const document = draft ? storedSetup(draft.document) : null;
    return { live, draft: draft && document ? { document, revision: draft.revision, basedOn: draft.basedOn, changes: changesBetween(live.document, document, await this.names(companyId)) } : null, versions };
  }

  /** Saves the draft. `revision` is the one the page read (0 when there was no draft), `basedOn` the live version it showed. */
  async saveDraft(companyId: string, { revision, basedOn }: { revision: number; basedOn: number }, input: unknown, actorId: string) {
    const live = await this.live(companyId);
    if (live.version !== basedOn) throw changedMeanwhile();
    const document = this.read(input);
    await this.check(companyId, live.document, document);
    const json = document as unknown as Prisma.InputJsonValue;
    if (revision === 0) {
      const made = await this.prisma.crmSetupVersion.createMany({ data: [{ companyId, version: 0, basedOn: live.version, document: json, createdById: actorId }], skipDuplicates: true });
      if (made.count === 0) throw changedMeanwhile();
    } else {
      const saved = await this.prisma.crmSetupVersion.updateMany({ where: { companyId, state: CrmSetupState.DRAFT, revision }, data: { document: json, basedOn: live.version, revision: { increment: 1 } } });
      if (saved.count === 0) throw changedMeanwhile();
    }
    return this.overview(companyId);
  }

  async discardDraft(companyId: string, revision: number) {
    const gone = await this.prisma.crmSetupVersion.deleteMany({ where: { companyId, state: CrmSetupState.DRAFT, revision } });
    if (gone.count === 0) throw changedMeanwhile();
    return this.overview(companyId);
  }

  async publish(companyId: string, revision: number, reason: string, actorId: string) {
    const draft = await this.prisma.crmSetupVersion.findFirst({ where: { companyId, state: CrmSetupState.DRAFT, revision } });
    if (!draft) throw changedMeanwhile();
    const live = await this.live(companyId);
    if (live.version !== draft.basedOn) throw changedMeanwhile();
    const document = this.read(draft.document);
    await this.check(companyId, live.document, document);
    await this.publishVersion(companyId, live.version, document, actorId, reason, draft);
    return this.overview(companyId);
  }

  /** An older version again, as a new one. Keys that came later stay, switched off, because leads may use them. */
  async goBack(companyId: string, version: number, reason: string, actorId: string) {
    const live = await this.live(companyId);
    const document = this.read(this.earlier(await this.published(companyId, version), live.document));
    await this.check(companyId, live.document, document);
    await this.prisma.$transaction(async (tx) => {
      await this.publishVersion(companyId, live.version, document, actorId, reason, undefined, tx);
      await undoMerges(tx, document, companyId, version, actorId);
    }, LONG);
    return this.overview(companyId);
  }

  private async published(companyId: string, version: number): Promise<CrmSetup> {
    const row = await this.prisma.crmSetupVersion.findFirst({ where: { companyId, version, state: CrmSetupState.PUBLISHED } });
    if (!row && version !== 0) throw new NotFoundException('This version does not exist');
    return row ? storedSetup(row.document) : STARTER_SETUP;
  }

  /** An old document with every key that came after it, switched off. */
  private earlier(old: CrmSetup, now: CrmSetup): CrmSetup {
    const live = { document: now };
    const kept = <T extends { key: string }>(before: T[], now: T[], off: (one: T) => T) => [...before, ...now.filter((one) => !before.some((other) => other.key === one.key)).map(off)];
    return {
      ...old,
      statuses: kept(old.statuses, live.document.statuses, (one) => ({ ...one, active: false })),
      sources: kept(old.sources, live.document.sources, (one) => ({ ...one, active: false })),
      fields: kept(old.fields, live.document.fields, (one) => ({ ...one, active: false })),
      moreFields: { deal: kept(old.moreFields.deal, live.document.moreFields.deal, (one) => ({ ...one, active: false })), person: kept(old.moreFields.person, live.document.moreFields.person, (one) => ({ ...one, active: false })), company: kept(old.moreFields.company, live.document.moreFields.company, (one) => ({ ...one, active: false })) },
      questions: kept(old.questions, live.document.questions, (one) => ({ ...one, needed: false })),
      pipelines: kept(old.pipelines, live.document.pipelines, (one) => ({ ...one, active: false })).map((pipeline) => {
        const now = live.document.pipelines.find((one) => one.key === pipeline.key);
        if (!now) return pipeline;
        // Open ones stay before won and lost, where they belong should they be switched on again.
        const stages = kept(pipeline.stages, now.stages, (one) => ({ ...one, active: false }));
        return { ...pipeline, stages: [...stages.filter((one) => one.kind === 'OPEN'), ...stages.filter((one) => one.kind !== 'OPEN')] };
      }),
      lostReasons: kept(old.lostReasons, live.document.lostReasons, (one) => ({ ...one, active: false })),
      // What came later stays hidden from whom it was, so that switching it on again shows it to nobody new.
      hidden: [...old.hidden, ...live.document.hidden.filter((one) => ![...old.fields, ...old.questions, { key: 'budget' }].some((had) => had.key === one.key))],
    };
  }

  /** A pack laid on the document the page holds, keeping what the shop changed. Saves nothing: the draft does that. */
  applyPack(input: unknown, key: string): Merged {
    const current = this.read(input);
    const pack = PACKS.find((one) => one.key === key);
    if (!pack) throw new NotFoundException('There is no such pack');
    return mergePack(current, packAt(current.pack, current.packVersion), pack.versions[pack.versions.length - 1]!);
  }

  /** Where made-up leads would go with a document. Reads only. */
  async trySamples(companyId: string, input: unknown, samples: SampleLead[]) {
    const setup = this.read(input);
    return Promise.all(
      samples.map(async (sample) => {
        const rule = ruleFor(setup, { shopId: sample.shopId ?? null, city: sample.city, productGroup: sample.productGroup, sourceKey: sample.source });
        const able = sample.shopId ? await assignees(this.prisma, companyId, sample.shopId) : [];
        const people = (rule?.userIds ?? []).flatMap((id) => able.find((one) => one.id === id)?.name ?? []);
        const answers = { need: sample.need ?? '', budget: sample.budget ?? null, neededBy: sample.neededBy ? new Date(sample.neededBy) : null, answers: sample.answers ?? {} };
        return {
          goesTo: people.length > 0 ? people : null,
          rule: rule && people.length > 0 ? rule.index + 1 : null,
          qualified: isQualified(setup, answers),
          missing: openQuestions(setup, answers).filter((one) => one.needed && !one.answered).map((one) => one.label),
        };
      }),
    );
  }

  /** Everybody who can be given leads, by shop, for the rules. */
  async people(companyId: string) {
    const shops = await this.prisma.shop.findMany({ where: { companyId, isActive: true }, select: { id: true, shopName: true }, orderBy: { shopName: 'asc' } });
    return Promise.all(shops.map(async (shop) => ({ id: shop.id, name: shop.shopName, people: await assignees(this.prisma, companyId, shop.id) })));
  }

  /** Approved WhatsApp messages without blanks: the ones the AI may write first. */
  templates(companyId: string) {
    return this.prisma.crmWaTemplate.findMany({ where: { companyId, status: 'APPROVED', variables: { isEmpty: true } }, select: { id: true, title: true }, orderBy: { title: 'asc' } });
  }

  /** What the AI did this month for each shop, and what it cost SoftDigit. */
  async aiUse(companyId: string, now = new Date()) {
    const rows = await this.prisma.crmAiRun.groupBy({ by: ['shopId'], where: { companyId, createdAt: { gte: allowanceMonthStart(now) } }, _count: { _all: true }, _sum: { costMicros: true }, orderBy: { shopId: 'asc' } });
    const names = new Map((await this.prisma.shop.findMany({ where: { companyId }, select: { id: true, shopName: true } })).map((one) => [one.id, one.shopName]));
    return rows
      .map((one) => ({ shop: one.shopId ? (names.get(one.shopId) ?? 'A shop that is gone') : 'No shop yet', checks: one._count._all, costMicros: Number(one._sum.costMicros ?? 0) }))
      .sort((a, b) => b.checks - a.checks || a.shop.localeCompare(b.shop));
  }

  /** The company's own email texts: an automation or a series can send them. */
  emailTemplates(companyId: string) {
    return this.prisma.crmEmailTemplate.findMany({ where: { companyId }, select: { id: true, name: true }, orderBy: { name: 'asc' }, take: 100 });
  }

  /** The saved connections an automation can call. */
  async connections(companyId: string): Promise<string[]> {
    const rows = await this.prisma.integrationConnection.findMany({ where: { companyId }, select: { name: true }, orderBy: { name: 'asc' } });
    return rows.map((one) => one.name);
  }

  /** What an automation shows by name: everybody who can be given leads, the messages and the connections. */
  async automationChoices(companyId: string) {
    const [shops, templates, connections, emailTemplates] = await Promise.all([this.people(companyId), this.templates(companyId), this.connections(companyId), this.emailTemplates(companyId)]);
    const people = [...new Map(shops.flatMap((shop) => shop.people.map((one) => [one.id, { id: one.id, name: one.name }] as const))).values()].sort((a, b) => a.name.localeCompare(b.name));
    return { people, templates, connections, emailTemplates };
  }

  /** What one automation would do for a lead like this one. Nothing is written or sent. */
  async previewAutomation(companyId: string, setup: CrmSetup, automation: Automation, facts: Facts): Promise<Preview> {
    const { people, templates, emailTemplates } = await this.automationChoices(companyId);
    return preview(automation, facts, setup, {
      person: (id) => people.find((one) => one.id === id)?.name ?? 'somebody who left',
      template: (id) => templates.find((one) => one.id === id)?.title ?? emailTemplates.find((one) => one.id === id)?.name ?? 'a message that is gone',
    });
  }

  /** The same for a draft in Control Center, which has no lead of the customer to try it on. */
  async tryAutomation(companyId: string, document: unknown, automationKey: string, facts: Facts): Promise<Preview> {
    const setup = this.read(document);
    const automation = setup.automations.find((one) => one.key === automationKey);
    if (!automation) throw new BadRequestException('There is no such automation');
    return this.previewAutomation(companyId, setup, automation, facts);
  }

  /** What the AI draws an automation from: the document being edited, and what it may name. */
  async draftContext(companyId: string, document: unknown) {
    return { setup: this.read(document), choices: await this.automationChoices(companyId) };
  }

  /** Groups a new customer can be put into. */
  customerGroups(companyId: string) {
    return this.prisma.customerGroup.findMany({ where: { companyId, isActive: true, isGroup: false }, select: { id: true, name: true }, orderBy: { name: 'asc' } });
  }

  private async names(companyId: string): Promise<Names> {
    const [shops, groups, messages, emails] = await Promise.all([this.people(companyId), this.prisma.customerGroup.findMany({ where: { companyId }, select: { id: true, name: true } }), this.prisma.crmWaTemplate.findMany({ where: { companyId }, select: { id: true, title: true } }), this.emailTemplates(companyId)]);
    return new Map([...shops.flatMap((shop) => [[shop.id, shop.name] as const, ...shop.people.map((one) => [one.id, one.name] as const)]), ...groups.map((one) => [one.id, one.name] as const), ...messages.map((one) => [one.id, one.title] as const), ...emails.map((one) => [one.id, one.name] as const)]);
  }

  // ── inside ────────────────────────────────────────────────────────────────

  private read(input: unknown): CrmSetup {
    const parsed = crmSetupSchema.safeParse(input);
    if (!parsed.success) throw new BadRequestException({ code: 'SETUP_NOT_VALID', message: parsed.error.issues[0].message, details: { issues: parsed.error.issues.map(({ path, message }) => ({ path: path.join('.'), message })) } });
    return parsed.data;
  }

  /** What a document alone cannot tell: people and shops of this company, and keys that leads use. */
  private async check(companyId: string, live: CrmSetup, next: CrmSetup): Promise<void> {
    const lost = lostKeys(live, next);
    if (lost.length > 0) throw new BadRequestException(`Switch these off instead of removing them, because leads or deals may use them: ${lost.join(', ')}`);
    const kinds = changedKinds(live, next);
    if (kinds.length > 0) throw new BadRequestException(`These statuses must keep their kind: ${kinds.join(', ')}`);
    const stages = changedStageKinds(live, next);
    if (stages.length > 0) throw new BadRequestException(`These stages must keep their kind, because deals may stand in them: ${stages.join(', ')}`);
    const types = changedTypes(live, next);
    if (types.length > 0) throw new BadRequestException(`The type of a field cannot change, because leads have answers of it: ${types.join(', ')}. Switch it off and add a new one`);
    const shopIds = [...new Set(next.assignment.flatMap((rule) => rule.shopIds))];
    if (shopIds.length > 0 && (await this.prisma.shop.count({ where: { companyId, id: { in: shopIds } } })) !== shopIds.length) throw new BadRequestException('A rule names a shop that is not in this company');
    const userIds = [...new Set(next.assignment.flatMap((rule) => rule.userIds))];
    if (userIds.length > 0) {
      const able = new Set((await this.people(companyId)).flatMap((shop) => shop.people.map((one) => one.id)));
      if (userIds.some((id) => !able.has(id))) throw new BadRequestException('A rule names a person who cannot work leads');
    }
    if (next.dealApproverId && (await this.prisma.companyMembership.count({ where: { companyId, userId: next.dealApproverId, status: MembershipStatus.ACTIVE } })) === 0) throw new BadRequestException('The person who approves deals is not in this company');
    const named = [...new Set(next.dealRules.flatMap((rule) => rule.approverIds))];
    if (named.length > 0 && (await this.prisma.companyMembership.count({ where: { companyId, userId: { in: named }, status: MembershipStatus.ACTIVE } })) !== named.length) throw new BadRequestException('A person who approves deals by a rule is not in this company any more. Choose another');
    // Whoever approves does it on the Approvals page.
    const asksApproval = next.dealRules.length > 0 || next.pipelines.some((pipeline) => pipeline.active && pipeline.stages.some((one) => one.active && one.needs.approval));
    if (asksApproval && !(await this.modules.isEnabled(companyId, null, 'approvals'))) throw new BadRequestException('Switch Approvals on for this company before a deal needs an approval');
    if (next.whatsapp.shopId && (await this.prisma.shop.count({ where: { companyId, id: next.whatsapp.shopId } })) === 0) throw new BadRequestException('The shop for new WhatsApp chats is not in this company');
    if (next.conversion.customerGroupId) await assignableNode(this.prisma, companyId, 'customerGroup', next.conversion.customerGroupId);
    await this.checkAutomations(companyId, next);
  }

  /** What an automation speaks of must be there, and it may not do what only a fact or a person does. */
  private async checkAutomations(companyId: string, next: CrmSetup): Promise<void> {
    const on = next.features.automations ? next.automations.filter((one) => one.active) : [];
    if (on.length === 0) return;
    const refuse = (automation: Automation, message: string): never => {
      throw new BadRequestException(`Automation "${automation.name}": ${message}`);
    };
    const members = new Set((await this.prisma.companyMembership.findMany({ where: { companyId, status: MembershipStatus.ACTIVE }, select: { userId: true } })).map((one) => one.userId));
    const workers = new Set((await this.people(companyId)).flatMap((shop) => shop.people.map((one) => one.id)));
    for (const automation of on) {
      const { type } = automation.trigger;
      const nothing = unknownValue(automation, next, workers);
      if (nothing) refuse(automation, nothing);
      const steps = allSteps(automation.steps);
      for (const step of steps) {
        if (step.kind !== 'do') continue;
        if (step.action === 'status') {
          const status = next.statuses.find((one) => one.key === step.statusKey && one.active);
          if (!status) refuse(automation, 'there is no such status');
          else if (Object.values(FACT_STATUS).includes(status.key as never) || status.kind === CrmStatusKind.CONVERTED) refuse(automation, `"${status.name}" is set by what happens, not by an automation`);
          else if (status.kind === CrmStatusKind.CLOSED) refuse(automation, 'a person closes a lead, with the reason');
        }
        if (step.action === 'assign' && step.to !== 'rule' && !workers.has(step.to)) refuse(automation, 'the person it gives leads to cannot work them');
        if (step.action === 'notify' && step.who !== 'owner' && !members.has(step.who)) refuse(automation, 'the person it tells is not in this company');
        if (step.action === 'approval') {
          if (!members.has(step.approverId)) refuse(automation, 'the person who approves is not in this company');
          if (!(await this.modules.isEnabled(companyId, null, 'approvals'))) refuse(automation, 'switch Approvals on for this company first');
        }
        if (step.action === 'message') {
          if (!next.features.inbox) refuse(automation, 'switch the WhatsApp inbox on before it sends a message');
          const template = await this.prisma.crmWaTemplate.findFirst({ where: { id: step.templateId, companyId } });
          if (!template || template.status !== 'APPROVED' || template.variables.length > 0) refuse(automation, 'choose an approved message without blanks');
        }
        if (step.action === 'email') {
          if (!next.features.automationEmails || !next.features.email) refuse(automation, 'switch on the email inbox and the emails in automations before it sends one');
          if (step.purpose === 'PROMOTION' && !next.features.emailCampaigns) refuse(automation, 'offers by email are not allowed for this company');
          if ((await this.prisma.crmEmailTemplate.count({ where: { id: step.templateId, companyId } })) === 0) refuse(automation, 'choose an email text that is there');
        }
        if (step.action === 'webhook' && (await this.prisma.integrationConnection.count({ where: { companyId, name: step.connection } })) === 0) refuse(automation, `there is no saved connection "${step.connection}"`);
      }
      // One person must not be greeted twice.
      const greets = (type === 'lead_created' || type === 'form_sent') && steps.some((step) => step.kind === 'do' && step.action === 'message');
      if (greets && next.features.aiChat && next.ai.firstTemplate) refuse(automation, 'the AI already writes first to form leads. Take its first message away, or the message from this automation');
    }
  }

  private async publishVersion(companyId: string, from: number, content: CrmSetup, actorId: string, reason: string, draft?: { id: string; revision: number }, db: Db = this.prisma): Promise<LiveSetup> {
    const version = from + 1;
    const publishedAt = new Date();
    const document = stampAutomations((await this.live(companyId, db)).document, content, publishedAt);
    const published = { state: CrmSetupState.PUBLISHED, version, reason, publishedById: actorId, publishedAt, document: document as unknown as Prisma.InputJsonValue };
    try {
      if (draft) {
        // Saved again by somebody while this was being published: look at it first.
        const done = await db.crmSetupVersion.updateMany({ where: { id: draft.id, revision: draft.revision, state: CrmSetupState.DRAFT }, data: published });
        if (done.count === 0) throw changedMeanwhile();
      } else await db.crmSetupVersion.create({ data: { companyId, basedOn: from, createdById: actorId, ...published } });
    } catch (error) {
      // Two people published at once: the number is taken.
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') throw changedMeanwhile();
      throw error;
    }
    await this.audit.log({ companyId, userId: actorId, action: AuditAction.UPDATE, entityType: 'crm_setup', newValues: { version }, reason });
    return { version, document, publishedAt: published.publishedAt };
  }
}

export const changedMeanwhile = () => new ConflictException({ code: 'SETUP_CHANGED', message: 'Somebody changed the setup in the meantime. Load it again.' });
