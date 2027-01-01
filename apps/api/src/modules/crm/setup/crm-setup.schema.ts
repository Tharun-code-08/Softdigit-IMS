import { CrmStageKind, CrmStatusKind } from '@prisma/client';
import { z } from 'zod';
import { formulaRefs, parseFormula } from '../../../common/utils/formula';
import { STARTING_HOURS, automationSchema, workingHoursSchema } from '../automations/automation.schema';
import { REPORT_KEYS, STARTING_BOXES } from '../reports/report-keys';
import { BUILTIN_CHECKS, CHECKED, checkedField } from './checks';

/**
 * The CRM setup of one company: which statuses, sources, questions and fields it has, when a lead is
 * qualified, who receives it, and what happens on conversion. One document per version (CrmSetupVersion).
 *
 * Leads store the `key` of a status and a source, so a key never changes and never disappears: an entry is
 * switched off instead (see `keptKeys`).
 */
const key = z.string().regex(/^[a-z][a-z0-9_]{0,39}$/, 'Use small letters, digits and _');
const name = z.string().trim().min(1).max(60);
const uuid = z.string().uuid();

export const statusSchema = z.strictObject({ key, name, kind: z.enum(CrmStatusKind), active: z.boolean() });
export const sourceSchema = z.strictObject({ key, name, active: z.boolean() });
/** An answer a lead needs before it counts as qualified. `builtin` ones read a column of the lead. */
/** `ask` is how the AI is to ask it; without one, a plain question is made of the name. */
export const questionSchema = z.strictObject({ key, label: name, needed: z.boolean(), ask: z.string().trim().max(200).optional() });
export const fieldSchema = z.strictObject({
  key,
  label: name,
  type: z.enum(['text', 'number', 'date', 'yes_no', 'choice', 'money', 'phone', 'email', 'link', 'calculated', 'person', 'product', 'file']),
  choices: z.array(z.string().trim().min(1).max(60)).max(30).default([]),
  /** Only of a calculated field: numbers, + - * / and brackets over number fields, money fields and `budget`. */
  formula: z.string().trim().max(200).optional(),
  active: z.boolean(),
});
/** A field of a deal, a person or a company. Nothing worked out or pointed to: those belong to an enquiry. */
export const moreFieldSchema = z.strictObject({ key, label: name, type: z.enum(['text', 'number', 'date', 'yes_no', 'choice', 'money', 'phone', 'email', 'link']), choices: z.array(z.string().trim().min(1).max(60)).max(30).default([]), active: z.boolean() });
export const MORE_FIELDS_OF = ['deal', 'person', 'company'] as const;
const moreFields = z.array(moreFieldSchema).max(20);
export const moreFieldsSchema = z.strictObject({ deal: moreFields, person: moreFields, company: moreFields });
const NO_MORE_FIELDS: z.infer<typeof moreFieldsSchema> = { deal: [], person: [], company: [] };
/** A rule of the shop for what may be saved (`checks.ts`). `message` is what the person reads; without one it is made from the rule. */
export const checkSchema = z.strictObject({ key, of: z.enum(CHECKED), field: key, is: z.enum(['filled', 'at_most', 'at_least']), value: z.number().min(-1e12).max(1e12).nullable().default(null), message: z.string().trim().max(200).default(''), active: z.boolean() });
export const ruleSchema = z.strictObject({
  /** All that are filled in must fit. `sources` came later, so a rule from before has none. */
  sources: z.array(key).max(40).optional(),
  shopIds: z.array(uuid).max(50).default([]),
  cities: z.array(z.string().trim().min(1).max(80)).max(50).default([]),
  productGroups: z.array(z.string().trim().min(1).max(100)).max(50).default([]),
  /** Given in turn. */
  userIds: z.array(uuid).min(1).max(50),
});

/** Roles a field can be hidden from. The owner and admins always see everything. */
export const HIDE_FROM = ['INVENTORY_MANAGER', 'PURCHASE_MANAGER', 'SALES', 'EMPLOYEE', 'WAREHOUSE_STAFF', 'VIEWER', 'SHOP_USER', 'ACCOUNTANT'] as const;
export const hiddenSchema = z.strictObject({ key, roles: z.array(z.enum(HIDE_FROM)).min(1).max(HIDE_FROM.length) });
/** The cards of the lead page's side column. A layout only arranges them: what a role may see is `hidden`'s to say. */
export const PAGE_CARDS = ['score', 'need', 'qualify', 'person', 'form', 'deals', 'quotations', 'automations', 'comments', 'others'] as const;
export const layoutSchema = z.strictObject({ role: z.enum(['OWNER', 'ADMIN', ...HIDE_FROM]), cards: z.array(z.enum(PAGE_CARDS)).max(PAGE_CARDS.length) });

/** What a deal must have before it can be moved into a stage. */
export const NO_NEEDS = { value: false, expectedOn: false, products: false, quotation: false, approval: false };
const needsSchema = z.strictObject({ value: z.boolean(), expectedOn: z.boolean(), products: z.boolean(), quotation: z.boolean(), approval: z.boolean() });
const stageSchema = z.strictObject({ key, name, kind: z.enum(CrmStageKind), chance: z.number().int().min(0).max(100), active: z.boolean(), needs: needsSchema.default(NO_NEEDS) });
/** A way of selling: its stages in order. A deal stays in its pipeline. */
export const pipelineSchema = z.strictObject({ key, name, active: z.boolean(), stages: z.array(stageSchema).min(3).max(20) });
export const lostReasonSchema = z.strictObject({ key, name, active: z.boolean() });
/**
 * A deal that somebody has to say yes to before it is won, or before it comes into the stages named (`pipeline:stage`): from
 * this worth on, or from this many percent below the normal prices. The approvers are asked one after the other.
 */
export const dealRuleSchema = z
  .strictObject({
    by: z.enum(['amount', 'discount']),
    from: z.number().positive().max(1_000_000_000_000),
    stages: z.array(z.string().regex(/^[a-z][a-z0-9_]{0,39}:[a-z][a-z0-9_]{0,39}$/)).max(20),
    approverIds: z.array(uuid).min(1).max(2).refine((ids) => new Set(ids).size === ids.length, 'Name two different people'),
  })
  .refine((rule) => rule.by === 'amount' || rule.from <= 100, 'A discount is at most 100 percent');
const stage = (stageKey: string, label: string, kind: CrmStageKind, chance: number) => ({ key: stageKey, name: label, kind, chance, active: true, needs: NO_NEEDS });
const STARTING_PIPELINES: z.infer<typeof pipelineSchema>[] = [
  { key: 'sales', name: 'Sales', active: true, stages: [stage('new', 'New', 'OPEN', 10), stage('quoted', 'Quoted', 'OPEN', 40), stage('negotiation', 'Negotiation', 'OPEN', 70), stage('won', 'Won', 'WON', 100), stage('lost', 'Lost', 'LOST', 0)] },
];
const STARTING_LOST_REASONS = [['price', 'Price too high'], ['elsewhere', 'Bought elsewhere'], ['not_needed', 'Not needed any more'], ['cannot_supply', 'We could not supply'], ['silent', 'Stopped answering'], ['other', 'Other']].map(([reasonKey, label]) => ({ key: reasonKey, name: label, active: true }));

/**
 * Which features are on. A setup from before a feature came has no entry for it, and gets what a new workspace gets.
 * On: what the shop's own people do with their own records. Off until SoftDigit switches them on: the inbox and every other way
 * strangers reach the CRM, because it keeps what strangers write; the AI, and campaigns, which write to customers.
 */
const on = z.boolean().default(true);
const off = z.boolean().default(false);
/**
 * Step 5 of round 2 (#1175). `emailCampaigns` and `automationEmails` let a shop send offers by email. Until then such mail
 * came only from Control Center, so the owner of SoftDigit has to allow it for a workspace before it is switched on.
 */
const NEW_FEATURES = { serviceDesk: off, articles: off, leadCampaigns: off, emailCampaigns: off, automationEmails: off, series: off, siteChat: off };
export const featuresSchema = z.strictObject({ import: on, export: on, dashboard: on, quotations: on, comments: on, assistant: on, inbox: z.boolean().default(false), email: z.boolean().default(false), forms: z.boolean().default(false), hooks: z.boolean().default(false), googleLeads: z.boolean().default(false), metaLeads: z.boolean().default(false), marketplaces: z.boolean().default(false), aiScore: z.boolean().default(false), aiChat: z.boolean().default(false), deals: on, automations: on, reportBuilder: on, campaigns: z.boolean().default(false), care: on, insights: on, meetings: z.boolean().default(false), booking: z.boolean().default(false), loyalty: z.boolean().default(false), visits: z.boolean().default(false), ...NEW_FEATURES });
const DEFAULT_FEATURES: z.infer<typeof featuresSchema> = { import: true, export: true, dashboard: true, quotations: true, comments: true, assistant: true, inbox: false, email: false, forms: false, hooks: false, googleLeads: false, metaLeads: false, marketplaces: false, aiScore: false, aiChat: false, deals: true, automations: true, reportBuilder: true, campaigns: false, care: true, insights: true, meetings: false, booking: false, loyalty: false, visits: false, serviceDesk: false, articles: false, leadCampaigns: false, emailCampaigns: false, automationEmails: false, series: false, siteChat: false };
/** Where a new chat goes when the company has several shops, and whether the person is asked which branch. */
export const whatsappSchema = z.strictObject({
  shopId: uuid.nullable().default(null),
  askBranch: z.boolean().default(false),
  /** What Meta charges for one campaign message, in rupees. SoftDigit sets it; without it no campaign can be sent. */
  campaignRate: z.number().min(0).max(1000).nullable().default(null),
  /** People campaigns may write to in 24 hours. Meta starts a new business at 250 and raises it. */
  campaignsADay: z.number().int().min(1).max(100_000).default(250),
});
const NO_WHATSAPP_CHOICE: z.infer<typeof whatsappSchema> = { shopId: null, askBranch: false, campaignRate: null, campaignsADay: 250 };

/** What the AI looks for in an enquiry. The shop says what each is worth. */
export const AI_SIGNALS = {
  saidNeed: 'Said what they need',
  saidBudget: 'Named a budget',
  saidWhen: 'Said when they need it',
  soon: 'Needs it within a month',
  business: 'Buys for a business',
  askedPrice: 'Asked the price or whether it is in stock',
  onlyLooking: 'Is only looking around',
} as const;
export type AiSignal = keyof typeof AI_SIGNALS;
const worth = z.number().int().min(-100).max(100);
export const scoringSchema = z
  .strictObject({
    points: z.strictObject(Object.fromEntries(Object.keys(AI_SIGNALS).map((signal) => [signal, worth])) as Record<AiSignal, typeof worth>),
    hotFrom: z.number().int().min(1).max(700),
    warmFrom: z.number().int().min(0).max(700),
  })
  .refine((scoring) => scoring.warmFrom <= scoring.hotFrom, { message: 'Warm starts at or below Hot' });
const STARTING_SCORING: z.infer<typeof scoringSchema> = { points: { saidNeed: 20, saidBudget: 20, saidWhen: 15, soon: 25, business: 10, askedPrice: 10, onlyLooking: -20 }, hotFrom: 60, warmFrom: 30 };
/** SoftDigit's part: what the shop sells, which doubts are marked, and how many times a month the AI may be asked. */
export const aiSchema = z.strictObject({
  about: z.string().trim().max(1000),
  marks: z.strictObject({ company: z.boolean(), mistake: z.boolean(), junk: z.boolean() }),
  monthlyRuns: z.number().int().min(0).max(100_000),
  /** After this many questions the chat goes to a person. */
  askLimit: z.number().int().min(1).max(20).default(6),
  /** As long as this without an answer, too. Under 24 hours, while a person can still write freely. */
  quietHours: z.number().int().min(1).max(22).default(4),
  /** The approved WhatsApp message the AI sends first to a form lead who ticked for it. None: it does not write first. */
  firstTemplate: z.string().uuid().nullable().default(null),
});
const STARTING_AI: z.infer<typeof aiSchema> = { about: '', marks: { company: true, mistake: true, junk: true }, monthlyRuns: 2000, askLimit: 6, quietHours: 4, firstTemplate: null };

/**
 * Points for purchases. `pointsPer100`: for each full 100 of an invoice without tax; none while it is 0. Sales count from
 * `startsOn`, so that switching it on does not give away points for years of old invoices.
 */
export const loyaltySchema = z
  .strictObject({
    pointsPer100: z.number().int().min(0).max(1000),
    expiryMonths: z.number().int().min(1).max(120).nullable(),
    /** For whoever sent somebody who then bought for the first time. */
    referralPoints: z.number().int().min(0).max(100_000),
    startsOn: z.iso.date().nullable(),
  })
  .refine((rule) => (rule.pointsPer100 === 0 && rule.referralPoints === 0) || rule.startsOn !== null, { path: ['startsOn'], message: 'Choose from which day sales count for points' });
export type LoyaltyRule = z.infer<typeof loyaltySchema>;
const NO_LOYALTY: LoyaltyRule = { pointsPer100: 0, expiryMonths: null, referralPoints: 0, startsOn: null };
/** How long the place of a check-in at a customer is kept. */
export const visitsSchema = z.strictObject({ keepPlaceDays: z.number().int().min(1).max(365) });
const STARTING_VISITS: z.infer<typeof visitsSchema> = { keepPlaceDays: 90 };

/** By when a ticket has to be solved, in hours the company is at work, for each priority. */
export const PRIORITIES = ['URGENT', 'HIGH', 'NORMAL', 'LOW'] as const;
export type Priority = (typeof PRIORITIES)[number];
const hours = z.number().int().min(1).max(720);
export const serviceSchema = z.strictObject({ hours: z.strictObject({ URGENT: hours, HIGH: hours, NORMAL: hours, LOW: hours }) });
const STARTING_SERVICE: z.infer<typeof serviceSchema> = { hours: { URGENT: 4, HIGH: 9, NORMAL: 18, LOW: 45 } };
/** People who may get an offer by email in 24 hours, from campaigns and automations together. */
export const emailOffersSchema = z.strictObject({ aDay: z.number().int().min(1).max(5_000) });
const STARTING_EMAIL_OFFERS: z.infer<typeof emailOffersSchema> = { aDay: 200 };

export const OWNER_MAY = ['statuses', 'sources', 'fields', 'assignment', 'questions', 'scoring', 'dashboardBoxes', 'automations', 'customerMoney', 'cleanup', 'loyalty', 'visits', 'service', 'moreFields', 'checks', 'pipelines', 'lostReasons', 'dealRules'] as const;
export type OwnerMay = (typeof OWNER_MAY)[number];
/** Fields a shop owner may add on their own. */
export const MOST_OWNER_FIELDS = 10;

/** Statuses the program itself sets by a fact. They can be renamed and moved, not switched off. */
export const FACT_STATUS = { created: 'new', given: 'assigned', tried: 'attempting', answered: 'contacted', qualified: 'qualified', converted: 'converted' } as const;
const FIXED_KIND: Readonly<Record<string, CrmStatusKind>> = {
  new: CrmStatusKind.NEW,
  assigned: CrmStatusKind.WORKING,
  attempting: CrmStatusKind.WORKING,
  contacted: CrmStatusKind.WORKING,
  qualified: CrmStatusKind.QUALIFIED,
  converted: CrmStatusKind.CONVERTED,
};
/** Questions answered by a column of the lead. */
export const BUILTIN_QUESTIONS = ['need', 'budget', 'needed_by'] as const;

const unique = (rows: { key: string }[]) => new Set(rows.map((row) => row.key)).size === rows.length;

const NO_CLEANUP: { closedLeadMonths: number | null } = { closedLeadMonths: null };

export const crmSetupSchema = z
  .strictObject({
    pack: key,
    /** Which version of the pack was laid on last, so an update knows what the shop changed since. */
    packVersion: z.number().int().min(1).default(1),
    statuses: z.array(statusSchema).min(6).max(30),
    sources: z.array(sourceSchema).min(1).max(40),
    questions: z.array(questionSchema).max(20),
    fields: z.array(fieldSchema).max(50),
    moreFields: moreFieldsSchema.default(NO_MORE_FIELDS),
    checks: z.array(checkSchema).max(30).default([]),
    /** `budget`, a field or a question of the shop's own, and the roles that neither see nor change it. */
    hidden: z.array(hiddenSchema).max(70).default([]),
    layouts: z.array(layoutSchema).max(10).default([]),
    assignment: z.array(ruleSchema).max(50),
    conversion: z.strictObject({ keepSalesPerson: z.boolean(), askGstin: z.boolean(), startQuotation: z.boolean(), customerGroupId: uuid.nullable() }),
    /** Everybody in a shop sees all its leads. */
    shopSeesAll: z.boolean(),
    /** Invoices, payments and the balance on the page of a person or a company, for those who may read Accounting anyway. */
    customerMoney: z.boolean().default(false),
    /** Closed leads that never bought go to the Bin after this many months. Null: they stay. */
    cleanup: z.strictObject({ closedLeadMonths: z.number().int().min(6).max(60).nullable() }).default(NO_CLEANUP),
    loyalty: loyaltySchema.default(NO_LOYALTY),
    visits: visitsSchema.default(STARTING_VISITS),
    service: serviceSchema.default(STARTING_SERVICE),
    emailOffers: emailOffersSchema.default(STARTING_EMAIL_OFFERS),
    ownerMay: z.array(z.enum(OWNER_MAY)),
    features: featuresSchema.default(DEFAULT_FEATURES),
    whatsapp: whatsappSchema.default(NO_WHATSAPP_CHOICE),
    scoring: scoringSchema.default(STARTING_SCORING),
    ai: aiSchema.default(STARTING_AI),
    pipelines: z.array(pipelineSchema).min(1).max(10).default(STARTING_PIPELINES),
    lostReasons: z.array(lostReasonSchema).min(1).max(30).default(STARTING_LOST_REASONS),
    /** The reports people who do not see the whole company may open. */
    staffReports: z.array(z.enum(REPORT_KEYS)).default([...REPORT_KEYS]),
    /** The reports shown as boxes on the dashboard, in this order. */
    dashboardBoxes: z.array(z.enum(REPORT_KEYS)).refine((keys) => new Set(keys).size === keys.length, 'Each box once').default(STARTING_BOXES),
    /** Who says yes to a move into a stage that needs approval. */
    dealApproverId: uuid.nullable().default(null),
    /** Deals that need a yes by what they are, beside the stages that always ask. */
    dealRules: z.array(dealRuleSchema).max(20).default([]),
    /** What happens by itself, and when the company is at work. */
    automations: z.array(automationSchema).max(50).default([]),
    workingHours: workingHoursSchema.default(STARTING_HOURS),
  })
  .superRefine((setup, ctx) => {
    const problem = (path: string, message: string) => ctx.addIssue({ code: 'custom', path: [path], message });
    for (const list of ['statuses', 'sources', 'questions', 'fields', 'pipelines', 'lostReasons', 'automations', 'checks'] as const) if (!unique(setup[list])) problem(list, 'Two entries have the same key');
    for (const of of MORE_FIELDS_OF) {
      if (!unique(setup.moreFields[of])) problem('moreFields', 'Two entries have the same key');
      for (const field of setup.moreFields[of]) {
        if (BUILTIN_CHECKS[of][field.key]) problem('moreFields', `"${field.label}" has the name of something that is there already`);
        if (field.type === 'choice' && field.choices.length === 0) problem('moreFields', `Give "${field.label}" at least one choice`);
      }
    }
    for (const check of setup.checks.filter((one) => one.active)) {
      const field = checkedField(setup, check.of, check.field);
      if (!field) problem('checks', `A rule is about "${check.field}", which is not there or switched off`);
      else if (check.is !== 'filled' && field.kind !== 'number') problem('checks', `"${field.label}" holds no number, so it has no limit`);
      if (check.is !== 'filled' && check.value === null) problem('checks', `Give the limit for "${field?.label ?? check.field}"`);
    }
    for (const pipeline of setup.pipelines) {
      if (!unique(pipeline.stages)) problem('pipelines', `Two stages of "${pipeline.name}" have the same key`);
      for (const kind of ['OPEN', 'WON', 'LOST'] as const) if (!pipeline.stages.some((one) => one.active && one.kind === kind)) problem('pipelines', `"${pipeline.name}" needs a stage that is ${{ OPEN: 'open', WON: 'won', LOST: 'lost' }[kind]}`);
      for (const one of pipeline.stages) if ((one.kind === 'WON' && one.chance !== 100) || (one.kind === 'LOST' && one.chance !== 0)) problem('pipelines', `A won stage is certain and a lost one is not: check "${one.name}"`);
      // Nothing may stand between a deal and being made, or being given up.
      const first = pipeline.stages.find((one) => one.active && one.kind === 'OPEN');
      for (const one of pipeline.stages) {
        if (one.kind === 'LOST' && Object.values(one.needs).some(Boolean)) problem('pipelines', `Nothing can be asked before "${one.name}": it is how a sale is lost`);
        if (one === first && (one.needs.quotation || one.needs.approval)) problem('pipelines', `"${one.name}" is where a deal starts: it cannot need a quotation or an approval`);
      }
    }
    for (const ref of setup.dealRules.flatMap((rule) => rule.stages)) {
      const [pipelineKey, stageKey] = ref.split(':');
      const stages = setup.pipelines.find((one) => one.key === pipelineKey)?.stages ?? [];
      const named = stages.find((one) => one.key === stageKey);
      if (!named) problem('dealRules', 'An approval rule names a stage that is not there');
      else if (named.kind === 'LOST') problem('dealRules', `Nobody can be asked before "${named.name}": it is how a sale is lost`);
      else if (named === stages.find((one) => one.active && one.kind === 'OPEN')) problem('dealRules', `"${named.name}" is where a deal starts: nobody can be asked before it. Change the approval rule first`);
    }
    if (!setup.pipelines.some((one) => one.active)) problem('pipelines', 'Keep at least one pipeline on');
    if (!setup.lostReasons.some((one) => one.active)) problem('lostReasons', 'Keep at least one reason for a lost sale on');
    if (!setup.dealApproverId && setup.pipelines.some((pipeline) => pipeline.active && pipeline.stages.some((one) => one.active && one.needs.approval))) problem('dealApproverId', 'Name who approves deals');
    // Chosen from a list on the screen: nobody can answer them in words.
    for (const field of setup.fields) if (['person', 'product', 'file'].includes(field.type) && setup.questions.some((one) => one.key === field.key)) problem('questions', `"${field.label}" is chosen from a list, so it cannot be asked`);
    const counted = new Set(['BUDGET', ...setup.fields.filter((one) => one.type === 'number' || one.type === 'money').map((one) => one.key.toUpperCase())]);
    for (const field of setup.fields.filter((one) => one.type === 'calculated')) {
      if (setup.questions.some((one) => one.key === field.key)) problem('questions', `"${field.label}" is worked out, so it cannot be asked`);
      try {
        const unknown = [...formulaRefs(parseFormula(field.formula ?? ''))].filter((code) => !counted.has(code));
        if (unknown.length > 0) problem('fields', `${field.label}: "${unknown[0]!.toLowerCase()}" is not a number field`);
      } catch (error) {
        problem('fields', `${field.label}: ${(error as Error).message}`);
      }
    }
    // One left over from a field that is gone does nothing, and hides it again should the field come back.
    for (const one of setup.hidden) if (one.key === 'need' || one.key === 'needed_by') problem('hidden', 'The need and the delivery date are always shown');
    if (setup.hidden.some((one) => setup.fields.some((field) => field.key === one.key && field.type === 'file'))) problem('hidden', 'A file cannot be hidden: it stays with the comments and files of the lead');
    if (!unique(setup.hidden)) problem('hidden', 'A field is listed twice');
    if (new Set(setup.layouts.map((one) => one.role)).size !== setup.layouts.length) problem('layouts', 'A role has two pages');
    if (setup.layouts.some((one) => new Set(one.cards).size !== one.cards.length)) problem('layouts', 'A card is listed twice');
    // Answers to questions and fields are stored together on the lead.
    const both = setup.fields.find((field) => setup.questions.some((one) => one.key === field.key));
    if (both) problem('fields', `"${both.label}" has the same key as a question`);
    for (const [fixed, kind] of Object.entries(FIXED_KIND)) {
      const status = setup.statuses.find((one) => one.key === fixed);
      if (!status?.active || status.kind !== kind) problem('statuses', `The status "${fixed}" is needed by the program: rename it, but keep it on`);
    }
    if (!setup.statuses.some((one) => one.active && one.kind === CrmStatusKind.CLOSED)) problem('statuses', 'Keep at least one status that closes a lead');
    if (!setup.sources.some((one) => one.active)) problem('sources', 'Keep at least one source on');
    if (setup.assignment.some((rule) => rule.sources?.some((named) => !setup.sources.some((one) => one.key === named)))) problem('assignment', 'A rule names a source that is not there');
    if (!setup.questions.some((one) => one.key === 'need' && one.needed)) problem('questions', 'The need is always asked');
    for (const field of setup.fields) if (field.type === 'choice' && field.choices.length === 0) problem('fields', `Give "${field.label}" at least one choice`);
  });

export type CrmSetup = z.infer<typeof crmSetupSchema>;
export type CrmStatus = CrmSetup['statuses'][number];

/** The sources of leads that come out of the inbox. Every setup has them. */
export const WHATSAPP_SOURCE = { key: 'whatsapp', name: 'WhatsApp', active: true };
export const EMAIL_SOURCE = { key: 'email', name: 'Email', active: true };
/** Leads from forms, from other systems and from Google's ad forms. */
export const WEBSITE_SOURCE = { key: 'website', name: 'Website', active: true };
export const GOOGLE_ADS_SOURCE = { key: 'google_ads', name: 'Google Ads', active: true };
/** Meta says which of the two a lead of its forms came from. */
export const FACEBOOK_SOURCE = { key: 'facebook', name: 'Facebook', active: true };
export const INSTAGRAM_SOURCE = { key: 'instagram', name: 'Instagram', active: true };
/** The marketplaces a shop can connect (`marketplaces/registry.ts`), by the same keys. */
export const MARKETPLACE_SOURCES = [{ key: 'indiamart', name: 'IndiaMART', active: true }, { key: 'tradeindia', name: 'TradeIndia', active: true }, { key: 'justdial', name: 'JustDial', active: true }];

/** A stored document, with what the schema got since it was stored: every part that has a default (`stored-setup.spec.ts`). */
export const storedSetup = (document: unknown): CrmSetup => {
  const setup = document as CrmSetup;
  const sources = [WHATSAPP_SOURCE, EMAIL_SOURCE, WEBSITE_SOURCE, GOOGLE_ADS_SOURCE, FACEBOOK_SOURCE, INSTAGRAM_SOURCE, ...MARKETPLACE_SOURCES].reduce((list, added) => (list.some((one) => one.key === added.key) || list.length >= 40 ? list : [...list, added]), setup.sources);
  return { ...setup, sources, packVersion: setup.packVersion ?? 1, hidden: setup.hidden ?? [], layouts: setup.layouts ?? [], customerMoney: setup.customerMoney ?? false, cleanup: setup.cleanup ?? NO_CLEANUP, service: setup.service ?? STARTING_SERVICE, emailOffers: setup.emailOffers ?? STARTING_EMAIL_OFFERS, features: { ...DEFAULT_FEATURES, ...setup.features }, whatsapp: { ...NO_WHATSAPP_CHOICE, ...setup.whatsapp }, scoring: setup.scoring ?? STARTING_SCORING, ai: { ...STARTING_AI, ...setup.ai }, pipelines: (setup.pipelines ?? STARTING_PIPELINES).map((pipeline) => ({ ...pipeline, stages: pipeline.stages.map((one) => ({ ...one, needs: { ...NO_NEEDS, ...one.needs } })) })), dealApproverId: setup.dealApproverId ?? null, dealRules: setup.dealRules ?? [], automations: setup.automations ?? [], workingHours: setup.workingHours ?? STARTING_HOURS, staffReports: setup.staffReports ?? [...REPORT_KEYS], dashboardBoxes: setup.dashboardBoxes ?? STARTING_BOXES, lostReasons: setup.lostReasons ?? STARTING_LOST_REASONS, loyalty: setup.loyalty ?? NO_LOYALTY, visits: setup.visits ?? STARTING_VISITS, moreFields: { ...NO_MORE_FIELDS, ...setup.moreFields }, checks: setup.checks ?? [] };
};

/** Keys that leads may already use and that the new version no longer has. */
export function lostKeys(before: CrmSetup, after: CrmSetup): string[] {
  const lost = (['statuses', 'sources', 'questions', 'fields', 'pipelines', 'lostReasons'] as const).flatMap((list) =>
    before[list].filter((row) => !after[list].some((one) => one.key === row.key)).map((row) => `${list}: ${row.key}`),
  );
  const more = MORE_FIELDS_OF.flatMap((of) => before.moreFields[of].filter((row) => !after.moreFields[of].some((one) => one.key === row.key)).map((row) => `moreFields: ${of}.${row.key}`));
  return [...lost, ...more, ...stagesBoth(before, after).flatMap(({ pipeline, was, now }) => (now ? [] : [`stages: ${pipeline}.${was.key}`]))];
}

type Stage = CrmSetup['pipelines'][number]['stages'][number];
/** Each stage of a pipeline that is still there, with what became of it. */
function stagesBoth(before: CrmSetup, after: CrmSetup): { pipeline: string; was: Stage; now?: Stage }[] {
  return before.pipelines.flatMap((pipeline) => {
    const next = after.pipelines.find((one) => one.key === pipeline.key);
    return next ? pipeline.stages.map((was) => ({ pipeline: pipeline.key, was, now: next.stages.find((one) => one.key === was.key) })) : [];
  });
}

/** A stage that would turn from open into won, or the like, under deals that stand in it. */
export function changedStageKinds(before: CrmSetup, after: CrmSetup): string[] {
  return stagesBoth(before, after).flatMap(({ pipeline, was, now }) => (now && now.kind !== was.kind ? [`${pipeline}.${was.key}`] : []));
}

/** A status whose kind would change under leads that have it. */
export function changedKinds(before: CrmSetup, after: CrmSetup): string[] {
  return before.statuses.filter((row) => after.statuses.some((one) => one.key === row.key && one.kind !== row.kind)).map((row) => row.key);
}

/** Fields whose type would change under answers that are stored already. */
export function changedTypes(before: CrmSetup, after: CrmSetup): string[] {
  const changed = (was: { key: string; type: string; label: string }[], now: { key: string; type: string }[]) => was.filter((row) => now.some((one) => one.key === row.key && one.type !== row.type)).map((row) => row.label);
  return [...changed(before.fields, after.fields), ...MORE_FIELDS_OF.flatMap((of) => changed(before.moreFields[of], after.moreFields[of]))];
}

const status = (statusKey: string, label: string, kind: CrmStatusKind) => ({ key: statusKey, name: label, kind, active: true });
const source = (sourceKey: string, label: string) => ({ key: sourceKey, name: label, active: true });

/** The starter pack: what a company has until SoftDigit publishes a setup for it. */
export const STARTER_SETUP: CrmSetup = {
  pack: 'retail_starter',
  packVersion: 1,
  statuses: [
    status('new', 'New', CrmStatusKind.NEW),
    status('assigned', 'Assigned', CrmStatusKind.WORKING),
    status('attempting', 'Attempting contact', CrmStatusKind.WORKING),
    status('contacted', 'Contacted', CrmStatusKind.WORKING),
    status('qualified', 'Qualified', CrmStatusKind.QUALIFIED),
    status('nurturing', 'Nurturing', CrmStatusKind.WORKING),
    status('converted', 'Converted', CrmStatusKind.CONVERTED),
    status('not_suitable', 'Not suitable', CrmStatusKind.CLOSED),
    status('lost', 'Lost', CrmStatusKind.CLOSED),
  ],
  sources: [source('walk_in', 'Walk-in'), source('phone_call', 'Phone call'), source('referral', 'Referral'), source('exhibition', 'Exhibition'), source('excel_import', 'Excel import'), source('other', 'Other'), source('whatsapp', 'WhatsApp'), source('email', 'Email'), source('website', 'Website'), source('google_ads', 'Google Ads'), source('facebook', 'Facebook'), source('instagram', 'Instagram'), ...MARKETPLACE_SOURCES],
  questions: [
    { key: 'need', label: 'Need is clear', needed: true },
    { key: 'budget', label: 'Budget given', needed: true },
    { key: 'needed_by', label: 'Delivery date given', needed: true },
    { key: 'decision_maker', label: 'Who decides', needed: false },
  ],
  hidden: [],
  layouts: [],
  fields: [],
  moreFields: NO_MORE_FIELDS,
  checks: [],
  assignment: [],
  conversion: { keepSalesPerson: true, askGstin: true, startQuotation: false, customerGroupId: null },
  shopSeesAll: false,
  customerMoney: false,
  cleanup: NO_CLEANUP,
  loyalty: NO_LOYALTY,
  visits: STARTING_VISITS,
  service: STARTING_SERVICE,
  emailOffers: STARTING_EMAIL_OFFERS,
  ownerMay: ['statuses', 'sources', 'fields', 'assignment', 'scoring', 'dashboardBoxes', 'automations', 'customerMoney', 'cleanup', 'loyalty', 'visits', 'service', 'moreFields', 'checks', 'pipelines', 'lostReasons', 'dealRules'],
  features: DEFAULT_FEATURES,
  pipelines: STARTING_PIPELINES,
  lostReasons: STARTING_LOST_REASONS,
  dealApproverId: null,
  dealRules: [],
  automations: [],
  workingHours: STARTING_HOURS,
  staffReports: [...REPORT_KEYS],
  dashboardBoxes: STARTING_BOXES,
  whatsapp: NO_WHATSAPP_CHOICE,
  scoring: STARTING_SCORING,
  ai: STARTING_AI,
};
