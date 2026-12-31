import { CrmStatusKind } from '@prisma/client';
import { z } from 'zod';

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
  type: z.enum(['text', 'number', 'date', 'yes_no', 'choice']),
  choices: z.array(z.string().trim().min(1).max(60)).max(30).default([]),
  active: z.boolean(),
});
export const ruleSchema = z.strictObject({
  /** All that are filled in must fit. */
  shopIds: z.array(uuid).max(50).default([]),
  cities: z.array(z.string().trim().min(1).max(80)).max(50).default([]),
  productGroups: z.array(z.string().trim().min(1).max(100)).max(50).default([]),
  /** Given in turn. */
  userIds: z.array(uuid).min(1).max(50),
});

/**
 * Which features are on. A setup from before a feature came has no entry for it: the parts of step 1 are then on.
 * The inbox and every other way strangers reach the CRM are off until SoftDigit switches them on, because it keeps what strangers write.
 */
const on = z.boolean().default(true);
export const featuresSchema = z.strictObject({ import: on, export: on, dashboard: on, quotations: on, comments: on, assistant: on, inbox: z.boolean().default(false), email: z.boolean().default(false), forms: z.boolean().default(false), hooks: z.boolean().default(false), googleLeads: z.boolean().default(false), metaLeads: z.boolean().default(false), aiScore: z.boolean().default(false), aiChat: z.boolean().default(false) });
const DEFAULT_FEATURES: z.infer<typeof featuresSchema> = { import: true, export: true, dashboard: true, quotations: true, comments: true, assistant: true, inbox: false, email: false, forms: false, hooks: false, googleLeads: false, metaLeads: false, aiScore: false, aiChat: false };
/** Where a new chat goes when the company has several shops, and whether the person is asked which branch. */
export const whatsappSchema = z.strictObject({ shopId: uuid.nullable().default(null), askBranch: z.boolean().default(false) });
const NO_WHATSAPP_CHOICE: z.infer<typeof whatsappSchema> = { shopId: null, askBranch: false };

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

export const OWNER_MAY = ['statuses', 'sources', 'fields', 'assignment', 'questions', 'scoring'] as const;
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

export const crmSetupSchema = z
  .strictObject({
    pack: key,
    statuses: z.array(statusSchema).min(6).max(30),
    sources: z.array(sourceSchema).min(1).max(40),
    questions: z.array(questionSchema).max(20),
    fields: z.array(fieldSchema).max(50),
    assignment: z.array(ruleSchema).max(50),
    conversion: z.strictObject({ keepSalesPerson: z.boolean(), askGstin: z.boolean(), startQuotation: z.boolean(), customerGroupId: uuid.nullable() }),
    /** Everybody in a shop sees all its leads. */
    shopSeesAll: z.boolean(),
    ownerMay: z.array(z.enum(OWNER_MAY)),
    features: featuresSchema.default(DEFAULT_FEATURES),
    whatsapp: whatsappSchema.default(NO_WHATSAPP_CHOICE),
    scoring: scoringSchema.default(STARTING_SCORING),
    ai: aiSchema.default(STARTING_AI),
  })
  .superRefine((setup, ctx) => {
    const problem = (path: string, message: string) => ctx.addIssue({ code: 'custom', path: [path], message });
    for (const list of ['statuses', 'sources', 'questions', 'fields'] as const) if (!unique(setup[list])) problem(list, 'Two entries have the same key');
    // Answers to questions and fields are stored together on the lead.
    const both = setup.fields.find((field) => setup.questions.some((one) => one.key === field.key));
    if (both) problem('fields', `"${both.label}" has the same key as a question`);
    for (const [fixed, kind] of Object.entries(FIXED_KIND)) {
      const status = setup.statuses.find((one) => one.key === fixed);
      if (!status?.active || status.kind !== kind) problem('statuses', `The status "${fixed}" is needed by the program: rename it, but keep it on`);
    }
    if (!setup.statuses.some((one) => one.active && one.kind === CrmStatusKind.CLOSED)) problem('statuses', 'Keep at least one status that closes a lead');
    if (!setup.sources.some((one) => one.active)) problem('sources', 'Keep at least one source on');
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

/** A stored document, with what the schema got since it was stored. */
export const storedSetup = (document: unknown): CrmSetup => {
  const setup = document as CrmSetup;
  const sources = [WHATSAPP_SOURCE, EMAIL_SOURCE, WEBSITE_SOURCE, GOOGLE_ADS_SOURCE, FACEBOOK_SOURCE, INSTAGRAM_SOURCE].reduce((list, added) => (list.some((one) => one.key === added.key) || list.length >= 40 ? list : [...list, added]), setup.sources);
  return { ...setup, sources, features: { ...DEFAULT_FEATURES, ...setup.features }, whatsapp: { ...NO_WHATSAPP_CHOICE, ...setup.whatsapp }, scoring: setup.scoring ?? STARTING_SCORING, ai: { ...STARTING_AI, ...setup.ai } };
};

/** Keys that leads may already use and that the new version no longer has. */
export function lostKeys(before: CrmSetup, after: CrmSetup): string[] {
  return (['statuses', 'sources', 'questions', 'fields'] as const).flatMap((list) =>
    before[list].filter((row) => !after[list].some((one) => one.key === row.key)).map((row) => `${list}: ${row.key}`),
  );
}

/** A status whose kind would change under leads that have it. */
export function changedKinds(before: CrmSetup, after: CrmSetup): string[] {
  return before.statuses.filter((row) => after.statuses.some((one) => one.key === row.key && one.kind !== row.kind)).map((row) => row.key);
}

/** Fields whose type would change under answers that are stored already. */
export function changedTypes(before: CrmSetup, after: CrmSetup): string[] {
  return before.fields.filter((row) => after.fields.some((one) => one.key === row.key && one.type !== row.type)).map((row) => row.label);
}

const status = (statusKey: string, label: string, kind: CrmStatusKind) => ({ key: statusKey, name: label, kind, active: true });
const source = (sourceKey: string, label: string) => ({ key: sourceKey, name: label, active: true });

/** The starter pack: what a company has until SoftDigit publishes a setup for it. */
export const STARTER_SETUP: CrmSetup = {
  pack: 'retail_starter',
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
  sources: [source('walk_in', 'Walk-in'), source('phone_call', 'Phone call'), source('referral', 'Referral'), source('exhibition', 'Exhibition'), source('excel_import', 'Excel import'), source('other', 'Other'), source('whatsapp', 'WhatsApp'), source('email', 'Email'), source('website', 'Website'), source('google_ads', 'Google Ads'), source('facebook', 'Facebook'), source('instagram', 'Instagram')],
  questions: [
    { key: 'need', label: 'Need is clear', needed: true },
    { key: 'budget', label: 'Budget given', needed: true },
    { key: 'needed_by', label: 'Delivery date given', needed: true },
    { key: 'decision_maker', label: 'Who decides', needed: false },
  ],
  fields: [],
  assignment: [],
  conversion: { keepSalesPerson: true, askGstin: true, startQuotation: false, customerGroupId: null },
  shopSeesAll: false,
  ownerMay: ['statuses', 'sources', 'fields', 'assignment', 'scoring'],
  features: DEFAULT_FEATURES,
  whatsapp: NO_WHATSAPP_CHOICE,
  scoring: STARTING_SCORING,
  ai: STARTING_AI,
};
