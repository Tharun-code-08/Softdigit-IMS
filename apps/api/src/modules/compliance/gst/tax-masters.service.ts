import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { AuditAction, Prisma } from '@prisma/client';
import type { RequestUser } from '../../../common/types/request-user';
import { isValidGstin } from '../../../common/utils/gstin';
import { assertShopScope } from '../../../common/utils/shop-scope';
import { PrismaService } from '../../../prisma/prisma.service';
import { AuditService } from '../../audit/audit.service';
import { assertAllowedGstRate, type GstComponent } from '../../../common/utils/gst-engine';
import type { TaxKind } from '../../../common/tax/tax-rule-match';

export const REGISTRATION_TYPES = ['REGULAR', 'COMPOSITION', 'SEZ'] as const;
const HSN_PATTERN = /^\d{4,8}$/;
const STATE_PATTERN = /^\d{2}$/;
const DEFAULT_RATES = [0, 0.25, 3, 5, 12, 18, 28, 40];
const rateName = (rate: Prisma.Decimal.Value) => `GST ${new Prisma.Decimal(rate).toString()}%`;
const p2002 = (error: unknown) => error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002';

/** The starting templates: in-state CGST + SGST, out-of-state IGST, each with cess, on the chart's tax accounts. */
const DEFAULT_TEMPLATES: { kind: TaxKind; name: string; category: string; components: [GstComponent, string][] }[] = [
  { kind: 'SALES', name: 'Output GST In-State', category: 'In-State', components: [['CGST', 'output_cgst'], ['SGST', 'output_sgst'], ['CESS', 'output_cess']] },
  { kind: 'SALES', name: 'Output GST Out-of-State', category: 'Out-of-State', components: [['IGST', 'output_igst'], ['CESS', 'output_cess']] },
  { kind: 'PURCHASE', name: 'Input GST In-State', category: 'In-State', components: [['CGST', 'input_cgst'], ['SGST', 'input_sgst'], ['CESS', 'input_cess']] },
  { kind: 'PURCHASE', name: 'Input GST Out-of-State', category: 'Out-of-State', components: [['IGST', 'input_igst'], ['CESS', 'input_cess']] },
];

export type RegistrationInput = { gstin: string; legalName?: string; tradeName?: string; registrationType?: string; address?: string; location?: string; pincode?: string; isDefault?: boolean };
export type RegistrationUpdate = Partial<Omit<RegistrationInput, 'gstin'>> & { isActive?: boolean };
export type ItemTaxInput = { name: string; gstRate: number; cessRate?: number; cessPerUnit?: number };
export type HsnInput = { code: string; description?: string; itemTaxTemplateId?: string | null };
export type TemplateInput = { name: string; kind: TaxKind; taxCategoryId?: string | null; components: { component: GstComponent; accountId: string }[] };
export type RuleInput = {
  kind: TaxKind;
  priority: number;
  supply?: string;
  partyRegistered?: string;
  gstRegistrationId?: string | null;
  partyStateCode?: string | null;
  taxCategoryId?: string | null;
  taxTemplateId: string;
};

/**
 * GST masters (accounting roadmap 4.1a): registrations (GSTINs) and the shops
 * under each, GST rates as data (item tax templates) and the HSN/SAC codes that
 * carry them, tax categories, sales and purchase tax templates (component →
 * account), and the rules that pick a template. Set up with sensible defaults in
 * one step; documents start using them in 4.1b.
 */
@Injectable()
export class TaxMastersService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  // ---------------------------------------------------------------- overview

  /** `booksSetUp`: false while the company has no books, so it has no tax templates or rules (they point at ledger accounts). */
  async overview(companyId: string) {
    const [registrations, shops, itemTaxTemplates, hsnCodes, categories, templates, rules, books] = await Promise.all([
      this.prisma.gstRegistration.findMany({ where: { companyId }, orderBy: [{ isDefault: 'desc' }, { gstin: 'asc' }] }),
      this.prisma.shop.findMany({ where: { companyId }, orderBy: { shopName: 'asc' }, select: { id: true, shopName: true, taxId: true, gstRegistrationId: true } }),
      this.prisma.itemTaxTemplate.findMany({ where: { companyId }, orderBy: [{ gstRate: 'asc' }, { name: 'asc' }], include: { _count: { select: { hsnCodes: true } } } }),
      this.prisma.hsnCode.findMany({ where: { companyId }, orderBy: { code: 'asc' }, include: { itemTaxTemplate: { select: { name: true } } } }),
      this.prisma.taxCategory.findMany({ where: { companyId }, orderBy: { name: 'asc' } }),
      this.prisma.taxTemplate.findMany({
        where: { companyId },
        orderBy: [{ kind: 'desc' }, { name: 'asc' }],
        include: { category: { select: { name: true } }, items: { include: { account: { select: { code: true, name: true } } } } },
      }),
      this.prisma.taxRule.findMany({
        where: { companyId },
        orderBy: [{ kind: 'desc' }, { priority: 'asc' }, { createdAt: 'asc' }],
        include: { template: { select: { name: true } }, category: { select: { name: true } }, registration: { select: { gstin: true } } },
      }),
      this.prisma.accountingSettings.findUnique({ where: { companyId }, select: { companyId: true } }),
    ]);
    const order: GstComponent[] = ['CGST', 'SGST', 'IGST', 'CESS'];
    return {
      booksSetUp: Boolean(books),
      registrations: registrations.map((r) => ({ ...r, shops: shops.filter((s) => s.gstRegistrationId === r.id).map((s) => ({ id: s.id, name: s.shopName })) })),
      shops,
      itemTaxTemplates: itemTaxTemplates.map(({ _count, ...t }) => ({ ...t, gstRate: t.gstRate.toString(), cessRate: t.cessRate.toString(), cessPerUnit: t.cessPerUnit.toString(), hsnCodes: _count.hsnCodes })),
      hsnCodes: hsnCodes.map(({ itemTaxTemplate, ...h }) => ({ ...h, isService: h.code.startsWith('99'), itemTaxTemplateName: itemTaxTemplate?.name ?? null })),
      categories,
      templates: templates.map(({ category, items, ...t }) => ({
        ...t,
        categoryName: category?.name ?? null,
        components: items
          .map((i) => ({ component: i.component, accountId: i.accountId, accountName: `${i.account.code} ${i.account.name}` }))
          .sort((a, b) => order.indexOf(a.component as GstComponent) - order.indexOf(b.component as GstComponent)),
      })),
      rules: rules.map(({ template, category, registration, ...r }) => ({ ...r, templateName: template.name, categoryName: category?.name ?? null, registrationGstin: registration?.gstin ?? null })),
    };
  }

  // ---------------------------------------------------------------- defaults

  /**
   * Start the GST masters: a registration for each GSTIN on the shops (and the
   * shops linked), the notified rates as item tax templates, In-State and
   * Out-of-State categories, sales and purchase templates on the chart's tax
   * accounts, and a rule for each (when there are none yet). Safe to run again.
   *
   * GST works without the books (module partition): then only the part that needs no
   * ledger account is started (registrations, rates, categories), and `booksSetUp` says
   * so. The templates and rules follow when the books are set up, which runs seedInTx.
   */
  async seedDefaults(user: RequestUser, companyId: string) {
    const result = await this.prisma.$transaction(async (tx) => {
      const booksSetUp = Boolean(await tx.accountingSettings.findUnique({ where: { companyId }, select: { companyId: true } }));
      return { ...(await this.seedInTx(tx, companyId, user.id, { ledger: booksSetUp })), booksSetUp };
    });
    await this.audit.logTenant(user, { action: AuditAction.CREATE, entityType: 'GST_MASTERS', entityId: companyId, newValues: result });
    return result;
  }

  /** `ledger: false` leaves out the tax templates and rules, which point at ledger accounts (no books yet). */
  async seedInTx(tx: Prisma.TransactionClient, companyId: string, actorId: string | null, options: { ledger?: boolean } = {}) {
    const counts = { registrations: 0, shopsLinked: 0, rates: 0, categories: 0, templates: 0, rules: 0 };
    // Registrations from the shops' GSTINs.
    const shops = await tx.shop.findMany({ where: { companyId }, select: { id: true, taxId: true, gstRegistrationId: true } });
    for (const shop of shops) {
      const gstin = shop.taxId?.trim().toUpperCase() ?? '';
      if (shop.gstRegistrationId || !isValidGstin(gstin)) continue;
      let registration = await tx.gstRegistration.findUnique({ where: { companyId_gstin: { companyId, gstin } } });
      if (!registration) {
        const first = (await tx.gstRegistration.count({ where: { companyId } })) === 0;
        registration = await tx.gstRegistration.create({ data: { companyId, gstin, stateCode: gstin.slice(0, 2), isDefault: first, createdById: actorId } });
        counts.registrations++;
      }
      await tx.shop.update({ where: { id: shop.id }, data: { gstRegistrationId: registration.id } });
      counts.shopsLinked++;
    }
    for (const rate of DEFAULT_RATES) {
      const name = rateName(rate);
      if (await tx.itemTaxTemplate.findUnique({ where: { companyId_name: { companyId, name } } })) continue;
      await tx.itemTaxTemplate.create({ data: { companyId, name, gstRate: rate } });
      counts.rates++;
    }
    const categoryId = new Map<string, string>();
    for (const name of ['In-State', 'Out-of-State']) {
      let category = await tx.taxCategory.findUnique({ where: { companyId_name: { companyId, name } } });
      if (!category) {
        category = await tx.taxCategory.create({ data: { companyId, name, description: name === 'In-State' ? 'CGST and SGST' : 'IGST' } });
        counts.categories++;
      }
      categoryId.set(name, category.id);
    }
    // A template made before the chart exists would have no accounts and would never get them.
    if (options.ledger === false) return counts;
    const accounts = new Map(
      (await tx.glAccount.findMany({ where: { companyId, templateKey: { not: null }, isGroup: false }, select: { id: true, templateKey: true } })).map((a) => [a.templateKey!, a.id]),
    );
    // Rules only for a kind that has none yet: never second-guess rules someone has set up.
    const hadRules = {
      SALES: (await tx.taxRule.count({ where: { companyId, kind: 'SALES' } })) > 0,
      PURCHASE: (await tx.taxRule.count({ where: { companyId, kind: 'PURCHASE' } })) > 0,
    };
    for (const def of DEFAULT_TEMPLATES) {
      let template = await tx.taxTemplate.findUnique({ where: { companyId_kind_name: { companyId, kind: def.kind, name: def.name } } });
      if (!template) {
        const items = def.components.filter(([, key]) => accounts.has(key)).map(([component, key]) => ({ companyId, component, accountId: accounts.get(key)! }));
        template = await tx.taxTemplate.create({ data: { companyId, name: def.name, kind: def.kind, taxCategoryId: categoryId.get(def.category), items: { createMany: { data: items } } } });
        counts.templates++;
      }
      if (hadRules[def.kind]) continue;
      const inState = def.category === 'In-State';
      await tx.taxRule.create({
        data: { companyId, kind: def.kind, priority: inState ? 10 : 20, supply: inState ? 'INTRA_STATE' : 'INTER_STATE', taxCategoryId: categoryId.get(def.category), taxTemplateId: template.id },
      });
      counts.rules++;
    }
    return counts;
  }

  // ---------------------------------------------------------------- registrations

  async createRegistration(user: RequestUser, companyId: string, dto: RegistrationInput) {
    const gstin = dto.gstin.trim().toUpperCase();
    if (!isValidGstin(gstin)) throw new BadRequestException(`${gstin} is not a valid GSTIN`);
    this.assertRegistrationType(dto.registrationType);
    try {
      const created = await this.prisma.$transaction(async (tx) => {
        const first = (await tx.gstRegistration.count({ where: { companyId } })) === 0;
        const isDefault = first || Boolean(dto.isDefault);
        if (isDefault) await tx.gstRegistration.updateMany({ where: { companyId, isDefault: true }, data: { isDefault: false } });
        return tx.gstRegistration.create({
          data: {
            companyId,
            gstin,
            stateCode: gstin.slice(0, 2),
            legalName: dto.legalName?.trim() || null,
            tradeName: dto.tradeName?.trim() || null,
            registrationType: dto.registrationType ?? 'REGULAR',
            address: dto.address?.trim() || null,
            location: dto.location?.trim() || null,
            pincode: this.pincode(dto.pincode),
            isDefault,
            createdById: user.id,
          },
        });
      });
      await this.audit.logTenant(user, { action: AuditAction.CREATE, entityType: 'GST_REGISTRATION', entityId: created.id, newValues: { gstin } });
      return created;
    } catch (error) {
      if (p2002(error)) throw new ConflictException(`${gstin} is already registered`);
      throw error;
    }
  }

  async updateRegistration(user: RequestUser, companyId: string, id: string, dto: RegistrationUpdate) {
    this.assertRegistrationType(dto.registrationType);
    const updated = await this.prisma.$transaction(async (tx) => {
      const existing = await tx.gstRegistration.findFirst({ where: { id, companyId } });
      if (!existing) throw new NotFoundException('GST registration not found');
      if (dto.isActive === false && existing.isDefault) throw new BadRequestException('Make another registration the default first');
      if (dto.isDefault && !(dto.isActive ?? existing.isActive)) throw new BadRequestException('Only an active registration can be the default');
      if (dto.isDefault) await tx.gstRegistration.updateMany({ where: { companyId, isDefault: true, id: { not: id } }, data: { isDefault: false } });
      if (dto.isDefault === false && existing.isDefault) throw new BadRequestException('Make another registration the default instead');
      return tx.gstRegistration.update({
        where: { id },
        data: {
          legalName: dto.legalName === undefined ? undefined : dto.legalName.trim() || null,
          tradeName: dto.tradeName === undefined ? undefined : dto.tradeName.trim() || null,
          registrationType: dto.registrationType,
          address: dto.address === undefined ? undefined : dto.address.trim() || null,
          location: dto.location === undefined ? undefined : dto.location.trim() || null,
          pincode: dto.pincode === undefined ? undefined : this.pincode(dto.pincode),
          isDefault: dto.isDefault,
          isActive: dto.isActive,
          updatedById: user.id,
        },
      });
    });
    await this.audit.logTenant(user, { action: AuditAction.UPDATE, entityType: 'GST_REGISTRATION', entityId: id, newValues: dto as Prisma.InputJsonObject });
    return updated;
  }

  /** A PIN code: six digits, not starting with 0; blank clears it. */
  private pincode(raw: string | undefined): string | null {
    const pin = raw?.trim() ?? '';
    if (!pin) return null;
    if (!/^[1-9]\d{5}$/.test(pin)) throw new BadRequestException(`${pin} is not a PIN code (six digits)`);
    return pin;
  }

  /** The registration a shop sells under; its GSTIN becomes the shop's (documents read it from there until 4.1b). */
  async setShopRegistration(user: RequestUser, companyId: string, shopId: string, registrationId: string | null) {
    const shop = await this.prisma.shop.findFirst({ where: { id: shopId, companyId }, select: { id: true } });
    if (!shop) throw new NotFoundException('Shop not found');
    assertShopScope(user, shopId);
    let gstin: string | undefined;
    if (registrationId) {
      const registration = await this.prisma.gstRegistration.findFirst({ where: { id: registrationId, companyId, isActive: true } });
      if (!registration) throw new BadRequestException('Choose an active GST registration of this company');
      gstin = registration.gstin;
    }
    const updated = await this.prisma.shop.update({ where: { id: shopId }, data: { gstRegistrationId: registrationId, ...(gstin ? { taxId: gstin } : {}) }, select: { id: true, shopName: true, taxId: true, gstRegistrationId: true } });
    await this.audit.logTenant(user, { action: AuditAction.UPDATE, entityType: 'SHOP', entityId: shopId, newValues: { gstRegistrationId: registrationId } });
    return updated;
  }

  // ---------------------------------------------------------------- rates and HSN

  async createItemTaxTemplate(user: RequestUser, companyId: string, dto: ItemTaxInput) {
    this.assertRates(dto);
    try {
      const created = await this.prisma.itemTaxTemplate.create({
        data: { companyId, name: dto.name.trim(), gstRate: dto.gstRate, cessRate: dto.cessRate ?? 0, cessPerUnit: dto.cessPerUnit ?? 0 },
      });
      await this.audit.logTenant(user, { action: AuditAction.CREATE, entityType: 'ITEM_TAX_TEMPLATE', entityId: created.id, newValues: { name: created.name, gstRate: dto.gstRate } });
      return created;
    } catch (error) {
      if (p2002(error)) throw new ConflictException(`There is already a rate called ${dto.name.trim()}`);
      throw error;
    }
  }

  async updateItemTaxTemplate(user: RequestUser, companyId: string, id: string, dto: Partial<ItemTaxInput> & { isActive?: boolean }) {
    const existing = await this.prisma.itemTaxTemplate.findFirst({ where: { id, companyId } });
    if (!existing) throw new NotFoundException('Item tax template not found');
    this.assertRates({ gstRate: dto.gstRate ?? existing.gstRate.toNumber(), cessRate: dto.cessRate, cessPerUnit: dto.cessPerUnit });
    try {
      const updated = await this.prisma.itemTaxTemplate.update({
        where: { id },
        data: { name: dto.name?.trim(), gstRate: dto.gstRate, cessRate: dto.cessRate, cessPerUnit: dto.cessPerUnit, isActive: dto.isActive },
      });
      await this.audit.logTenant(user, { action: AuditAction.UPDATE, entityType: 'ITEM_TAX_TEMPLATE', entityId: id, newValues: dto as Prisma.InputJsonObject });
      return updated;
    } catch (error) {
      if (p2002(error)) throw new ConflictException(`There is already a rate called ${dto.name?.trim()}`);
      throw error;
    }
  }

  async createHsn(user: RequestUser, companyId: string, dto: HsnInput) {
    const code = this.hsnCode(dto.code);
    if (dto.itemTaxTemplateId) await this.itemTaxTemplate(companyId, dto.itemTaxTemplateId);
    try {
      const created = await this.prisma.hsnCode.create({ data: { companyId, code, description: dto.description?.trim() || null, itemTaxTemplateId: dto.itemTaxTemplateId ?? null } });
      await this.audit.logTenant(user, { action: AuditAction.CREATE, entityType: 'HSN_CODE', entityId: created.id, newValues: { code } });
      return created;
    } catch (error) {
      if (p2002(error)) throw new ConflictException(`HSN/SAC ${code} is already in the list`);
      throw error;
    }
  }

  async updateHsn(user: RequestUser, companyId: string, id: string, dto: Partial<HsnInput>) {
    const existing = await this.prisma.hsnCode.findFirst({ where: { id, companyId } });
    if (!existing) throw new NotFoundException('HSN/SAC code not found');
    if (dto.itemTaxTemplateId) await this.itemTaxTemplate(companyId, dto.itemTaxTemplateId);
    const updated = await this.prisma.hsnCode.update({
      where: { id },
      data: { description: dto.description === undefined ? undefined : dto.description.trim() || null, itemTaxTemplateId: dto.itemTaxTemplateId },
    });
    await this.audit.logTenant(user, { action: AuditAction.UPDATE, entityType: 'HSN_CODE', entityId: id, newValues: dto as Prisma.InputJsonObject });
    return updated;
  }

  async deleteHsn(user: RequestUser, companyId: string, id: string) {
    const deleted = await this.prisma.hsnCode.deleteMany({ where: { id, companyId } });
    if (deleted.count !== 1) throw new NotFoundException('HSN/SAC code not found');
    await this.audit.logTenant(user, { action: AuditAction.DELETE, entityType: 'HSN_CODE', entityId: id });
    return { deleted: true };
  }

  /**
   * Add the products' HSN codes to the list, each with the rate its products
   * carry (the most common one where products disagree, which is reported).
   */
  async importHsnFromProducts(user: RequestUser, companyId: string) {
    const products = await this.prisma.product.findMany({ where: { companyId, hsnCode: { not: null } }, select: { hsnCode: true, gstRate: true } });
    const byCode = new Map<string, Map<string, number>>();
    for (const p of products) {
      const code = p.hsnCode?.trim() ?? '';
      if (!HSN_PATTERN.test(code)) continue;
      const rates = byCode.get(code) ?? new Map<string, number>();
      const rate = p.gstRate.toString();
      rates.set(rate, (rates.get(rate) ?? 0) + 1);
      byCode.set(code, rates);
    }
    const existing = new Set((await this.prisma.hsnCode.findMany({ where: { companyId }, select: { code: true } })).map((h) => h.code));
    const templates = await this.prisma.itemTaxTemplate.findMany({ where: { companyId, isActive: true, cessRate: 0, cessPerUnit: 0 } });
    const result = { created: 0, skipped: 0, conflicts: [] as { code: string; rates: string[] }[], unknownRates: [] as { code: string; rate: string }[] };
    for (const [code, rates] of [...byCode.entries()].sort(([a], [b]) => a.localeCompare(b))) {
      if (existing.has(code)) {
        result.skipped++;
        continue;
      }
      const ranked = [...rates.entries()].sort((a, b) => b[1] - a[1]);
      if (ranked.length > 1) result.conflicts.push({ code, rates: ranked.map(([r]) => r) });
      const rate = ranked[0][0];
      let template = templates.find((t) => t.gstRate.eq(rate));
      if (!template) {
        try {
          assertAllowedGstRate(rate);
          template = await this.prisma.itemTaxTemplate.upsert({
            where: { companyId_name: { companyId, name: rateName(rate) } },
            create: { companyId, name: rateName(rate), gstRate: rate },
            update: {},
          });
          templates.push(template);
        } catch {
          result.unknownRates.push({ code, rate });
        }
      }
      await this.prisma.hsnCode.create({ data: { companyId, code, itemTaxTemplateId: template?.id ?? null } });
      result.created++;
    }
    await this.audit.logTenant(user, { action: AuditAction.CREATE, entityType: 'HSN_CODE', entityId: companyId, newValues: { imported: result.created } });
    return result;
  }

  // ---------------------------------------------------------------- categories, templates, rules

  async createCategory(user: RequestUser, companyId: string, dto: { name: string; description?: string }) {
    try {
      const created = await this.prisma.taxCategory.create({ data: { companyId, name: dto.name.trim(), description: dto.description?.trim() || null } });
      await this.audit.logTenant(user, { action: AuditAction.CREATE, entityType: 'TAX_CATEGORY', entityId: created.id, newValues: { name: created.name } });
      return created;
    } catch (error) {
      if (p2002(error)) throw new ConflictException(`There is already a category called ${dto.name.trim()}`);
      throw error;
    }
  }

  async createTemplate(user: RequestUser, companyId: string, dto: TemplateInput) {
    const items = await this.templateItems(companyId, dto.components);
    if (dto.taxCategoryId) await this.category(companyId, dto.taxCategoryId);
    try {
      const created = await this.prisma.taxTemplate.create({
        data: { companyId, name: dto.name.trim(), kind: dto.kind, taxCategoryId: dto.taxCategoryId ?? null, items: { createMany: { data: items.map((i) => ({ ...i, companyId })) } } },
      });
      await this.audit.logTenant(user, { action: AuditAction.CREATE, entityType: 'TAX_TEMPLATE', entityId: created.id, newValues: { name: created.name, kind: dto.kind } });
      return created;
    } catch (error) {
      if (p2002(error)) throw new ConflictException(`There is already a ${dto.kind.toLowerCase()} template called ${dto.name.trim()}`);
      throw error;
    }
  }

  async updateTemplate(user: RequestUser, companyId: string, id: string, dto: Partial<Omit<TemplateInput, 'kind'>> & { isActive?: boolean }) {
    const existing = await this.prisma.taxTemplate.findFirst({ where: { id, companyId } });
    if (!existing) throw new NotFoundException('Tax template not found');
    const items = dto.components ? await this.templateItems(companyId, dto.components) : null;
    if (dto.taxCategoryId) await this.category(companyId, dto.taxCategoryId);
    const updated = await this.prisma.$transaction(async (tx) => {
      if (items) {
        await tx.taxTemplateItem.deleteMany({ where: { templateId: id } });
        await tx.taxTemplateItem.createMany({ data: items.map((i) => ({ ...i, companyId, templateId: id })) });
      }
      return tx.taxTemplate.update({ where: { id }, data: { name: dto.name?.trim(), taxCategoryId: dto.taxCategoryId, isActive: dto.isActive } });
    });
    await this.audit.logTenant(user, { action: AuditAction.UPDATE, entityType: 'TAX_TEMPLATE', entityId: id, newValues: dto as unknown as Prisma.InputJsonObject });
    return updated;
  }

  async createRule(user: RequestUser, companyId: string, dto: RuleInput) {
    const data = await this.ruleData(companyId, dto);
    const created = await this.prisma.taxRule.create({ data: { companyId, ...data } });
    await this.audit.logTenant(user, { action: AuditAction.CREATE, entityType: 'TAX_RULE', entityId: created.id, newValues: { kind: dto.kind, priority: dto.priority, taxTemplateId: dto.taxTemplateId } });
    return created;
  }

  async updateRule(user: RequestUser, companyId: string, id: string, dto: RuleInput & { isActive?: boolean }) {
    const existing = await this.prisma.taxRule.findFirst({ where: { id, companyId } });
    if (!existing) throw new NotFoundException('Tax rule not found');
    const data = await this.ruleData(companyId, dto);
    const updated = await this.prisma.taxRule.update({ where: { id }, data: { ...data, isActive: dto.isActive } });
    await this.audit.logTenant(user, { action: AuditAction.UPDATE, entityType: 'TAX_RULE', entityId: id, newValues: dto as unknown as Prisma.InputJsonObject });
    return updated;
  }

  async deleteRule(user: RequestUser, companyId: string, id: string) {
    const deleted = await this.prisma.taxRule.deleteMany({ where: { id, companyId } });
    if (deleted.count !== 1) throw new NotFoundException('Tax rule not found');
    await this.audit.logTenant(user, { action: AuditAction.DELETE, entityType: 'TAX_RULE', entityId: id });
    return { deleted: true };
  }

  // ---------------------------------------------------------------- internals

  private assertRegistrationType(type?: string) {
    if (type !== undefined && !REGISTRATION_TYPES.includes(type as (typeof REGISTRATION_TYPES)[number])) {
      throw new BadRequestException(`Registration type is one of ${REGISTRATION_TYPES.join(', ')}`);
    }
  }

  private assertRates(dto: { gstRate: number; cessRate?: number; cessPerUnit?: number }) {
    assertAllowedGstRate(dto.gstRate);
    if (dto.cessRate !== undefined && (dto.cessRate < 0 || dto.cessRate > 400)) throw new BadRequestException('Cess is between 0% and 400%');
    if (dto.cessPerUnit !== undefined && dto.cessPerUnit < 0) throw new BadRequestException('Cess per unit cannot be negative');
  }

  private hsnCode(raw: string) {
    const code = raw.trim().replace(/\s+/g, '');
    if (!HSN_PATTERN.test(code)) throw new BadRequestException('An HSN or SAC code is 4 to 8 digits');
    return code;
  }

  private async itemTaxTemplate(companyId: string, id: string) {
    const template = await this.prisma.itemTaxTemplate.findFirst({ where: { id, companyId } });
    if (!template) throw new BadRequestException('Item tax template not found');
    return template;
  }

  private async category(companyId: string, id: string) {
    const category = await this.prisma.taxCategory.findFirst({ where: { id, companyId } });
    if (!category) throw new BadRequestException('Tax category not found');
    return category;
  }

  private async templateItems(companyId: string, components: { component: GstComponent; accountId: string }[]) {
    if (!components.length) throw new BadRequestException('A tax template needs at least one component');
    if (new Set(components.map((c) => c.component)).size !== components.length) throw new BadRequestException('A component appears twice');
    const accounts = await this.prisma.glAccount.findMany({ where: { id: { in: components.map((c) => c.accountId) }, companyId, isGroup: false, isActive: true }, select: { id: true } });
    const ok = new Set(accounts.map((a) => a.id));
    if (components.some((c) => !ok.has(c.accountId))) throw new BadRequestException('Each component posts to an active ledger account of this company');
    return components.map((c) => ({ component: c.component, accountId: c.accountId }));
  }

  private async ruleData(companyId: string, dto: RuleInput) {
    const template = await this.prisma.taxTemplate.findFirst({ where: { id: dto.taxTemplateId, companyId } });
    if (!template) throw new BadRequestException('Tax template not found');
    if (template.kind !== dto.kind) throw new BadRequestException(`A ${dto.kind.toLowerCase()} rule needs a ${dto.kind.toLowerCase()} template`);
    if (dto.taxCategoryId) await this.category(companyId, dto.taxCategoryId);
    if (dto.gstRegistrationId && !(await this.prisma.gstRegistration.findFirst({ where: { id: dto.gstRegistrationId, companyId } }))) throw new BadRequestException('GST registration not found');
    const state = dto.partyStateCode?.trim() || null;
    if (state && !STATE_PATTERN.test(state)) throw new BadRequestException('A state code is two digits (e.g. 29 for Karnataka)');
    return {
      kind: dto.kind,
      priority: dto.priority,
      supply: dto.supply ?? 'ANY',
      partyRegistered: dto.partyRegistered ?? 'ANY',
      gstRegistrationId: dto.gstRegistrationId ?? null,
      partyStateCode: state,
      taxCategoryId: dto.taxCategoryId ?? template.taxCategoryId,
      taxTemplateId: template.id,
    };
  }
}
