import { NotFoundException } from '@nestjs/common';
import { GstSupplyType, Prisma } from '@prisma/client';
import type { GstComponent } from '../../../common/utils/gst-engine';
import { gstStateCodeFromTaxId } from '../../../common/utils/gst-supply-type';
import { pickRule, supplyBetween, type TaxKind } from './tax-rule-match';

type Db = Pick<Prisma.TransactionClient, 'shop' | 'gstRegistration' | 'taxRule' | 'taxTemplate'>;

/** The account each GST component posts to, from a tax template; a component without one posts to its default account. */
export type TaxAccounts = Partial<Record<GstComponent, string>>;

export type TemplateComponent = { component: GstComponent; accountId: string; accountName: string; usable: boolean };

export type DocumentTax = {
  registration: { id: string; gstin: string; stateCode: string } | null;
  ownStateCode: string | null;
  partyStateCode: string | null;
  partyRegistered: boolean;
  supply: GstSupplyType;
  rule: { id: string; priority: number } | null;
  category: { id: string; name: string } | null;
  template: { id: string; name: string; components: TemplateComponent[] } | null;
  /** The template's accounts that can take postings. */
  accounts: TaxAccounts;
};

const templateInclude = {
  items: { include: { account: { select: { id: true, code: true, name: true, isActive: true, isGroup: true } } } },
} satisfies Prisma.TaxTemplateInclude;
type TemplateRow = Prisma.TaxTemplateGetPayload<{ include: typeof templateInclude }>;

function describe(template: TemplateRow): { components: TemplateComponent[]; accounts: TaxAccounts } {
  const components = template.items.map((i) => ({
    component: i.component as GstComponent,
    accountId: i.account.id,
    accountName: `${i.account.code} ${i.account.name}`,
    // An account switched off or made a group since cannot take postings: that component falls back to its default account.
    usable: i.account.isActive && !i.account.isGroup,
  }));
  return { components, accounts: Object.fromEntries(components.filter((c) => c.usable).map((c) => [c.component, c.accountId])) as TaxAccounts };
}

/**
 * How a document is taxed: the registration the shop sells under, in-state or
 * out-of-state (the document's own supply when given, so the template always
 * matches the GST it charged), the rule that applies and so the template, and
 * the accounts its components post to.
 */
export async function resolveDocumentTax(
  db: Db,
  companyId: string,
  input: { kind: TaxKind; shopId: string; partyGstin?: string | null; partyStateCode?: string | null; supply?: GstSupplyType },
): Promise<DocumentTax> {
  const shop = await db.shop.findFirst({
    where: { id: input.shopId, companyId },
    select: { id: true, taxId: true, gstRegistration: { select: { id: true, gstin: true, stateCode: true, isActive: true } } },
  });
  if (!shop) throw new NotFoundException('Shop not found');
  let registration = shop.gstRegistration?.isActive ? shop.gstRegistration : null;
  if (!registration && shop.taxId) {
    registration = await db.gstRegistration.findFirst({ where: { companyId, gstin: shop.taxId.trim().toUpperCase(), isActive: true }, select: { id: true, gstin: true, stateCode: true, isActive: true } });
  }
  const ownStateCode = registration?.stateCode ?? gstStateCodeFromTaxId(shop.taxId);
  const partyGstin = input.partyGstin?.trim().toUpperCase() || null;
  const partyStateCode = input.partyStateCode?.trim() || gstStateCodeFromTaxId(partyGstin);
  const supply = input.supply ?? supplyBetween(ownStateCode, partyStateCode);
  const rules = await db.taxRule.findMany({
    where: { companyId, kind: input.kind, isActive: true },
    include: { category: { select: { id: true, name: true } }, template: { include: templateInclude } },
  });
  // A rule whose template is switched off is passed over, so the next matching rule applies.
  const rule = pickRule(
    rules.filter((r) => r.template.isActive),
    { supply, partyRegistered: Boolean(partyGstin), registrationId: registration?.id ?? null, partyStateCode },
  );
  const described = rule ? describe(rule.template) : null;
  return {
    registration: registration ? { id: registration.id, gstin: registration.gstin, stateCode: registration.stateCode } : null,
    ownStateCode,
    partyStateCode,
    partyRegistered: Boolean(partyGstin),
    supply,
    rule: rule ? { id: rule.id, priority: rule.priority } : null,
    category: rule?.category ?? null,
    template: rule && described ? { id: rule.template.id, name: rule.template.name, components: described.components } : null,
    accounts: described?.accounts ?? {},
  };
}

/** The posting accounts of a template a document already recorded (e.g. a credit note follows its invoice's). */
export async function templateAccounts(db: Pick<Prisma.TransactionClient, 'taxTemplate'>, templateId: string | null | undefined): Promise<TaxAccounts> {
  if (!templateId) return {};
  const template = await db.taxTemplate.findUnique({ where: { id: templateId }, include: templateInclude });
  return template ? describe(template).accounts : {};
}

/**
 * The template and accounts for a document: a sales or purchase document's own
 * rule, or nothing when the company has no tax rules (posting then uses the
 * default tax accounts, as before tax templates existed). A sale's place of
 * supply is the party state its rules match on (else the party's GSTIN state).
 */
export async function documentTaxTemplate(
  db: Db,
  shopId: string,
  input: { kind: TaxKind; partyGstin?: string | null; partyStateCode?: string | null; supply: GstSupplyType },
): Promise<{ templateId: string | null; accounts: TaxAccounts }> {
  const shop = await db.shop.findUnique({ where: { id: shopId }, select: { companyId: true } });
  if (!shop?.companyId) return { templateId: null, accounts: {} };
  const tax = await resolveDocumentTax(db, shop.companyId, { kind: input.kind, shopId, partyGstin: input.partyGstin, partyStateCode: input.partyStateCode, supply: input.supply });
  return { templateId: tax.template?.id ?? null, accounts: tax.accounts };
}
