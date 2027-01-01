import { describeAutomation } from '../automations/automation-preview';
import { REPORTS } from '../reports/report-defs';
import { checkText } from './checks';
import { FEATURE_NAME, type CrmFeatureKey } from './crm-features';
import { PACKS } from './packs';
import { AI_SIGNALS, PRIORITIES, type AiSignal, type CrmSetup } from './crm-setup.schema';

export type SetupChange = { question: string; live: string; draft: string };
/** Names of the people, shops and customer groups a setup speaks of, by id. */
export type Names = ReadonlyMap<string, string>;

const FIELD_TYPE = { text: 'text', number: 'number', date: 'date', yes_no: 'yes or no', choice: 'choice', money: 'money', phone: 'phone number', email: 'email address', link: 'web address', calculated: 'worked out', person: 'team member', product: 'product', file: 'file' } as const;
const PRIORITY_NAME = { URGENT: 'Urgent', HIGH: 'High', NORMAL: 'Normal', LOW: 'Low' } as const;
const NEEDS = { value: 'what it is worth', expectedOn: 'a date', products: 'products', quotation: 'a quotation', approval: 'an approval' } as const;
const PART = { statuses: 'Status names and order', sources: 'Lead sources', fields: 'Simple fields', assignment: 'Who receives which lead', questions: 'When a lead is qualified', scoring: 'What the AI\'s points are worth', automations: 'Automations', customerMoney: 'Money on customer pages', cleanup: 'Cleaning up old leads', loyalty: 'Points for purchases', visits: 'Visits at customers', service: 'By when a ticket is solved', moreFields: 'Fields of deals, people and companies', checks: 'Rules for what may be saved', pipelines: 'Sales stages', lostReasons: 'Why a sale is lost', dealRules: 'Which deals need an approval' } as const;

function ruleInWords(rule: CrmSetup['assignment'][number], names: Names, sources: CrmSetup['sources']): string {
  const name = (id: string) => names.get(id) ?? 'somebody who left';
  const when = [rule.shopIds.map(name).join(' or '), (rule.sources ?? []).map((key) => sources.find((one) => one.key === key)?.name ?? key).join(' or '), rule.cities.join(' or '), rule.productGroups.join(' or ')].filter(Boolean).join(', ');
  return `${when || 'Every lead'} to ${rule.userIds.map(name).join(' and ')}${rule.userIds.length > 1 ? ', in turn' : ''}`;
}

/** The questions of the setup page, each with its answer in words. */
const QUESTIONS: [string, (setup: CrmSetup, names: Names) => string[]][] = [
  ['Which pack is used?', (s) => [`${PACKS.find((one) => one.key === s.pack)?.name ?? s.pack}, version ${s.packVersion}`]],
  ['Which lead sources are on?', (s) => s.sources.filter((one) => one.active).map((one) => one.name)],
  ['Which statuses are there?', (s) => s.statuses.filter((one) => one.active).map((one) => one.name)],
  ['When is a lead qualified?', (s) => s.questions.filter((one) => one.needed).map((one) => one.label)],
  ['Which other answers can be given?', (s) => s.questions.filter((one) => !one.needed).map((one) => one.label)],
  ['What does the lead page show to each role?', (s) => s.layouts.map((one) => `${one.role}: ${one.cards.join(', ')}`)],
  ['Which fields are hidden from some roles?', (s) => s.hidden.map((one) => `${s.fields.find((field) => field.key === one.key)?.label ?? one.key}: ${one.roles.join(', ')}`)],
  ['Which fields does a lead have?', (s) => s.fields.filter((one) => one.active).map((one) => `${one.label} (${one.type === 'choice' ? one.choices.join(' / ') : one.type === 'calculated' ? `${FIELD_TYPE[one.type]}: ${one.formula ?? ''}` : FIELD_TYPE[one.type]})`)],
  ...(['deal', 'person', 'company'] as const).map((of): [string, (setup: CrmSetup) => string[]] => [`Which fields of its own does a ${of} have?`, (s) => s.moreFields[of].filter((one) => one.active).map((one) => `${one.label} (${one.type === 'choice' ? one.choices.join(' / ') : FIELD_TYPE[one.type]})`)]),
  ['What must be right before something is saved?', (s) => s.checks.filter((one) => one.active).map((one) => `A ${one.of}: ${checkText(s, one)}`)],
  ['Who receives which lead?', (s, names) => s.assignment.map((rule, i) => `${i + 1}. ${ruleInWords(rule, names, s.sources)}`)],
  ['What happens when a lead becomes a customer?', ({ conversion: c }, names) => [
    ...(c.keepSalesPerson ? ['Keep the salesperson'] : []),
    ...(c.askGstin ? ['Ask for the GSTIN of a company'] : []),
    ...(c.startQuotation ? ['Start a quotation at once'] : []),
    ...(c.customerGroupId ? [`Customer group: ${names.get(c.customerGroupId) ?? 'a group that is gone'}`] : []),
  ]],
  ['Does everybody in a shop see all its leads?', (s) => [s.shopSeesAll ? 'Yes' : 'No']],
  ["Do the CRM's customer pages show invoices, payments and the balance?", (s) => [s.customerMoney ? 'Yes, to those who may read Accounting' : 'No']],
  ['Are old closed leads removed?', (s) => [s.cleanup.closedLeadMonths ? `After ${s.cleanup.closedLeadMonths} months` : 'No']],
  ['Which points do customers get?', ({ loyalty: l }) => [
    ...(l.pointsPer100 > 0 ? [`${l.pointsPer100} for each 100 of a sale`] : []),
    ...(l.referralPoints > 0 ? [`${l.referralPoints} for sending somebody who buys`] : []),
    ...(l.startsOn ? [`Sales count from ${l.startsOn}`, l.expiryMonths ? `They end after ${l.expiryMonths} months` : 'They do not end'] : []),
  ]],
  ['How long is the place of a visit kept?', (s) => [`${s.visits.keepPlaceDays} days`]],
  ['By when is a ticket solved?', ({ features, service }) => (features.serviceDesk ? PRIORITIES.map((one) => `${PRIORITY_NAME[one]}: ${service.hours[one]} working hours`) : [])],
  ['How many people may get an offer by email in a day?', ({ features, emailOffers }) => (features.emailCampaigns || features.automationEmails ? [String(emailOffers.aDay)] : [])],
  ['Which features are on?', (s) => (Object.keys(FEATURE_NAME) as CrmFeatureKey[]).filter((one) => s.features[one]).map((one) => FEATURE_NAME[one])],
  ['Where does a new WhatsApp chat go?', (s, names) => [s.whatsapp.shopId ? (names.get(s.whatsapp.shopId) ?? 'a shop that is gone') : 'To the company list', ...(s.whatsapp.askBranch ? ['Ask which branch'] : [])]],
  ['What may campaigns do?', ({ features, whatsapp: w }) => (features.campaigns ? [w.campaignRate === null ? 'No price for a message set: none can be sent' : `One message costs ₹${w.campaignRate}`, `Up to ${w.campaignsADay} people a day`] : [])],
  ['How does the AI score a lead?', ({ scoring, ai }) => [
    ...(Object.keys(AI_SIGNALS) as AiSignal[]).map((signal) => `${AI_SIGNALS[signal]}: ${scoring.points[signal]}`),
    `Hot from ${scoring.hotFrom}`,
    `Warm from ${scoring.warmFrom}`,
    `Marks: ${(['company', 'mistake', 'junk'] as const).filter((mark) => ai.marks[mark]).join(', ') || 'none'}`,
    `Up to ${ai.monthlyRuns} AI checks a month`,
    ...(ai.about ? [`The shop sells: ${ai.about}`] : []),
  ]],
  ['How does the AI chat?', ({ features, ai, questions }) => (features.aiChat ? [
    `A person after ${ai.askLimit} questions`,
    `or after ${ai.quietHours} hours without an answer`,
    ai.firstTemplate ? 'Writes first to form leads' : 'Does not write first',
    ...questions.flatMap((one) => (one.needed && one.ask ? [`Asks "${one.ask}"`] : [])),
  ] : [])],
  ['Which sales stages are there?', ({ features, pipelines }) => (features.deals ? pipelines.filter((one) => one.active).map((one) => `${one.name}: ${one.stages.filter((stage) => stage.active).map((stage) => `${stage.name} (${stage.chance}%)`).join(', ')}`) : [])],
  ['What must a deal have before a stage?', ({ features, pipelines, dealApproverId }, names) => (features.deals ? [
    ...pipelines.filter((one) => one.active).flatMap((one) => one.stages.flatMap((stage) => {
      const asked = (Object.keys(NEEDS) as (keyof typeof NEEDS)[]).filter((need) => stage.active && stage.needs[need]).map((need) => NEEDS[need]);
      return asked.length > 0 ? [`${one.name}, ${stage.name}: ${asked.join(', ')}`] : [];
    })),
    ...(dealApproverId ? [`Approved by ${names.get(dealApproverId) ?? 'somebody who left'}`] : []),
  ] : [])],
  ['Which deals need an approval?', ({ features, dealRules, pipelines }, names) => (features.deals ? dealRules.map((rule) => {
    const where = rule.stages.map((ref) => pipelines.flatMap((one) => one.stages.flatMap((stage) => (`${one.key}:${stage.key}` === ref ? [`${one.name}, ${stage.name}`] : [])))[0] ?? ref);
    const from = rule.by === 'amount' ? `worth ₹${rule.from.toLocaleString('en-IN')} or more` : `${rule.from}% or more below the normal price`;
    return `${from}, before ${where.length > 0 ? where.join(' or ') : 'it is won'}: ${rule.approverIds.map((id) => names.get(id) ?? 'somebody who left').join(', then ')}`;
  }) : [])],
  ['Which reports do managers and salespeople see?', ({ staffReports }) => staffReports.map((key) => REPORTS[key].title)],
  ['Which boxes are on the dashboard?', ({ dashboardBoxes }) => dashboardBoxes.map((key, i) => `${i + 1}. ${REPORTS[key].title}`)],
  ['Why can a sale be lost?', ({ features, lostReasons }) => (features.deals ? lostReasons.filter((one) => one.active).map((one) => one.name) : [])],
  // Also while the feature is off: they are prepared before it is switched on.
  ['Which automations run?', (s, names) => s.automations.map((one) => describeAutomation(one, s, { person: (id) => names.get(id) ?? 'somebody who left', template: (id) => names.get(id) ?? 'a message that is gone' }))],
  ['When does the company work?', ({ workingHours: w }) => [`${w.days.map((day) => ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'][day]).join(', ')}, ${w.from} to ${w.to}`, ...(w.holidays.length ? [`Closed on ${w.holidays.join(', ')}`] : [])]],
  ['What may the shop owner change?', (s) => Object.entries(PART).filter(([part]) => (s.ownerMay as string[]).includes(part)).map(([, label]) => label)],
];

export function changesBetween(live: CrmSetup, draft: CrmSetup, names: Names = new Map()): SetupChange[] {
  return QUESTIONS.flatMap(([question, read]) => {
    const [before, after] = [live, draft].map((setup) => read(setup, names).join('; ') || 'Nothing');
    return before === after ? [] : [{ question, live: before, draft: after }];
  });
}
