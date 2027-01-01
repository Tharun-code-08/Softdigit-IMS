import { randomUUID } from 'node:crypto';
import type { CrmImport, Prisma } from '@prisma/client';
import { visibleContacts, visibleOrganisations, type CrmScope } from '../access/crm-access';
import { heardAlready } from '../automations/automation-origin';
import { changesOf, type Change } from '../leads/changes';
import { digitsOf } from '../people/same-person';
import { rulesBefore } from '../deals/deal-rules';
import type { CrmSetup } from '../setup/crm-setup.schema';
import type { ReadRow } from './import-rows';

type Tx = Prisma.TransactionClient;

/** What a list changes of one known person or company, and why another is left out. */
export type Update = { id: string; row: number; name: string; changes: Change[] };
export type LeftOut = { row: number; name: string; reason: string };
export type Updates = { updates: Update[]; leftOut: LeftOut[] };

/** One row for each record; a second row about the same one is left out, so that the first does not get lost without a word. */
function oncePerRecord<T extends { id: string }>(rows: ReadRow[], of: (row: ReadRow) => T[], nobody: string, change: (row: ReadRow, record: T) => Change[]): Updates {
  const seen = new Set<string>();
  const result: Updates = { updates: [], leftOut: [] };
  for (const row of rows) {
    const found = of(row);
    const reason = found.length === 0 ? nobody : found.length > 1 ? 'There are several of them in this shop. Merge them first' : seen.has(found[0]!.id) ? 'The same one stands further up in the file' : null;
    if (reason) {
      result.leftOut.push({ row: row.row, name: row.name, reason });
      continue;
    }
    seen.add(found[0]!.id);
    const changes = change(row, found[0]!);
    if (changes.length > 0) result.updates.push({ id: found[0]!.id, row: row.row, name: row.name, changes });
  }
  return result;
}

const filledIn = (values: Record<string, string | null | undefined>) => Object.fromEntries(Object.entries(values).filter(([, value]) => value));

/**
 * The details a list would change of the people this importer works with in the shop. An empty cell changes nothing.
 * Phone and email say who it is and are never changed. A colleague's own words on the same person are not touched.
 */
export async function personUpdates(db: Tx, scope: CrmScope, shopId: string, rows: ReadRow[], persons: ReadonlyMap<number, string>): Promise<Updates> {
  const contacts = await db.crmContact.findMany({ where: { AND: [visibleContacts(scope), { shopId, personId: { in: [...new Set(persons.values())] } }] }, orderBy: { createdAt: 'asc' }, select: { id: true, personId: true, name: true, city: true, organisation: { select: { name: true } } } });
  return oncePerRecord(rows, (row) => contacts.filter((one) => one.personId === persons.get(row.row)), 'A colleague works with this person', (row, contact) =>
    // A row without a name has the company's name in its place.
    changesOf({ name: contact.name, city: contact.city, organisation: contact.organisation?.name }, filledIn({ name: row.name === row.organisation ? null : row.name, city: row.city, organisation: row.organisation })));
}

/** The same for companies: found by their GSTIN, else by their name. */
export async function companyUpdates(db: Tx, scope: CrmScope, shopId: string, rows: ReadRow[]): Promise<Updates> {
  const known = await db.crmOrganisation.findMany({ where: { AND: [visibleOrganisations(scope), { shopId }] }, select: { id: true, name: true, gstin: true, city: true } });
  return oncePerRecord(rows, (row) => matching(known, row), 'A colleague works with this company', (row, one) => changesOf(one, filledIn({ name: row.name.toLowerCase() === one.name.toLowerCase() ? null : row.name, gstin: row.gstin, city: row.city })));
}

const matching = <T extends { name: string; gstin: string | null }>(known: T[], row: ReadRow): T[] => {
  const byGstin = row.gstin ? known.filter((one) => one.gstin === row.gstin) : [];
  return byGstin.length > 0 ? byGstin : known.filter((one) => one.name.toLowerCase() === row.name.toLowerCase());
};

/** Rows whose company this shop has, whoever works with it. */
export async function knownCompanies(db: Tx, companyId: string, shopId: string, rows: ReadRow[]): Promise<Set<number>> {
  const known = await db.crmOrganisation.findMany({ where: { companyId, shopId }, select: { name: true, gstin: true } });
  return new Set(rows.filter((row) => matching(known, row).length > 0).map((row) => row.row));
}

const valueOf = ({ changes }: Update, field: string) => changes.find((one) => one.field === field)?.to as string | undefined;

/** Writes what `personUpdates` found. `organisations` has the id of every company named in the list. */
export async function updatePeople(tx: Tx, updates: Update[], organisations: ReadonlyMap<string, string>): Promise<void> {
  for (const update of updates) {
    const company = valueOf(update, 'organisation');
    await tx.crmContact.update({ where: { id: update.id }, data: { name: valueOf(update, 'name'), city: valueOf(update, 'city'), organisationId: company ? organisations.get(company.toLowerCase()) : undefined } });
  }
}

export async function updateCompanies(tx: Tx, updates: Update[]): Promise<void> {
  for (const update of updates) await tx.crmOrganisation.update({ where: { id: update.id }, data: { name: valueOf(update, 'name'), gstin: valueOf(update, 'gstin'), city: valueOf(update, 'city') } });
}

export type People = { ownerId: string | null; actorId: string };

/** People without an enquiry. The same person twice in the file is added once. Gives how many. */
export async function addPeople(tx: Tx, batch: CrmImport, rows: ReadRow[], persons: ReadonlyMap<number, string>, organisations: ReadonlyMap<string, string>, { ownerId, actorId }: People): Promise<number> {
  const at = batch.createdAt;
  const added = new Map<string, Prisma.CrmContactCreateManyInput>();
  for (const one of rows) {
    const personId = persons.get(one.row)!;
    if (added.has(personId)) continue;
    added.set(personId, {
      companyId: batch.companyId, shopId: batch.shopId, personId, organisationId: one.organisation ? organisations.get(one.organisation.toLowerCase())! : null, name: one.name, phone: one.phone, phoneDigits: digitsOf(one.phone), email: one.email, city: one.city,
      ownerId, createdById: actorId, importId: batch.id, createdAt: at, updatedAt: at,
    });
  }
  await tx.crmContact.createMany({ data: [...added.values()] });
  return added.size;
}

export async function addCompanies(tx: Tx, batch: CrmImport, rows: ReadRow[], { ownerId, actorId }: People): Promise<number> {
  const at = batch.createdAt;
  const added = new Map<string, Prisma.CrmOrganisationCreateManyInput>();
  for (const one of rows) {
    const key = one.name.toLowerCase();
    if (!added.has(key)) added.set(key, { companyId: batch.companyId, shopId: batch.shopId, name: one.name, gstin: one.gstin, city: one.city, ownerId, createdById: actorId, importId: batch.id, createdAt: at, updatedAt: at });
  }
  await tx.crmOrganisation.createMany({ data: [...added.values()] });
  return added.size;
}

// ── deals ───────────────────────────────────────────────────────────────────

type Pipeline = CrmSetup['pipelines'][number];
export const importPipeline = (setup: Pick<CrmSetup, 'pipelines'>): Pipeline | undefined => setup.pipelines.find((one) => one.active);

/** Why a deal cannot be put where the row says, or null. A rule of a stage holds for a list as it does by hand. */
export function dealProblem(setup: Pick<CrmSetup, 'dealRules'>, pipeline: Pipeline, row: ReadRow): string | null {
  const stage = stageOf(pipeline, row);
  if (!stage) return `There is no open stage "${(row.stage ?? '').slice(0, 40)}"`;
  if (stage.needs.approval || stage.needs.products || stage.needs.quotation || rulesBefore(setup, pipeline.key, stage).length > 0) return `"${stage.name}" cannot be reached by a list. Move the deal there later`;
  if (stage.needs.value && !row.worth) return `"${stage.name}" needs what the deal is worth`;
  return stage.needs.expectedOn && !row.expectedOn ? `"${stage.name}" needs the day it is expected by` : null;
}
const stageOf = (pipeline: Pipeline, { stage }: ReadRow) => pipeline.stages.find((one) => one.active && one.kind === 'OPEN' && (!stage || one.name.trim().toLowerCase() === stage.trim().toLowerCase()));

/** A deal for each lead of the list. */
export async function addDeals(tx: Tx, batch: CrmImport, pipeline: Pipeline, made: { row: ReadRow; leadId: string; contactId: string; ownerId: string | null }[], actorId: string): Promise<void> {
  const at = batch.createdAt;
  const deals = made.map(({ row, leadId, contactId, ownerId }) => {
    const stage = stageOf(pipeline, row)!;
    return { stage, data: { id: randomUUID() as string, companyId: batch.companyId, shopId: batch.shopId, contactId, leadId, ownerId, title: (row.dealTitle || row.need || row.name).slice(0, 200), pipelineKey: pipeline.key, stageKey: stage.key, stageKind: stage.kind, value: row.worth, expectedOn: row.expectedOn ? new Date(row.expectedOn) : null, stageAt: at, createdById: actorId, createdAt: at } };
  });
  await tx.crmDeal.createMany({ data: deals.map((one) => one.data) });
  await tx.crmDealEvent.createMany({
    data: deals.map(({ stage, data }) => ({ companyId: data.companyId, dealId: data.id, type: 'CREATED', pipelineKey: pipeline.key, stageKey: stage.key, stageName: stage.name, stageKind: stage.kind, chance: stage.chance, value: data.value, shopId: data.shopId, ownerId: data.ownerId, actorId, createdAt: at, ...heardAlready(), autoSeenAt: at, data: { importId: batch.id } })),
  });
}
