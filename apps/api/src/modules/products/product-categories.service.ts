import { ConflictException, Injectable, NotFoundException, BadRequestException } from '@nestjs/common';
import { GlAccountType, Prisma, type ProductCategory } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import type { RequestUser } from '../../common/types/request-user';
import { requireCompanyId } from '../../common/utils/shop-scope';
import type { CreateProductCategoryDto, UpdateProductCategoryDto } from './dto/product-category.dto';

export type ProductCategoryView = {
  id: string;
  name: string;
  code: string;
  skuPrefix: string;
  description?: string;
  defaultHsnCode?: string;
  stockAccountId?: string;
};

/** The starter list a company gets the first time anyone opens its categories (as the browser list had). */
export const STARTER_CATEGORIES: CreateProductCategoryDto[] = [
  { name: 'Grocery', code: 'GROC', skuPrefix: 'GRC', description: 'Daily groceries', defaultHsnCode: '10063010' },
  { name: 'Household', code: 'HOUS', skuPrefix: 'HOU', description: 'Household items', defaultHsnCode: '34012000' },
  { name: 'Beverages', code: 'BEV', skuPrefix: 'BEV', description: 'Beverage products', defaultHsnCode: '22021000' },
  { name: 'Electronics', code: 'ELEC', skuPrefix: 'ELC', description: 'Electronic items', defaultHsnCode: '85171300' },
  { name: 'Others', code: 'OTHR', skuPrefix: 'OTH', description: 'Miscellaneous' },
];

/** "Fresh Fruit" -> "FRES"; at least 4 characters. */
export function codeFromName(name: string): string {
  const cleaned = name.trim().toUpperCase().replace(/[^A-Z0-9]/g, '');
  return (cleaned.slice(0, 4) || 'CAT').padEnd(4, 'X');
}

/** Three letters from the name, or a numbered variant when another category already uses them. */
export function skuPrefixFromName(name: string, taken: Iterable<string>): string {
  const used = new Set([...taken].map((t) => t.toUpperCase()));
  const base = (name.trim().toUpperCase().replace(/[^A-Z]/g, '').slice(0, 3) || 'PRD').padEnd(3, 'X');
  if (!used.has(base)) return base;
  for (let i = 2; i <= 99; i += 1) {
    const candidate = `${base.slice(0, 2)}${i}`.slice(0, 3);
    if (!used.has(candidate)) return candidate;
  }
  return `C${Date.now().toString().slice(-2)}`;
}

function view(row: ProductCategory): ProductCategoryView {
  return {
    id: row.id,
    name: row.name,
    code: row.code,
    skuPrefix: row.skuPrefix,
    ...(row.description ? { description: row.description } : {}),
    ...(row.defaultHsnCode ? { defaultHsnCode: row.defaultHsnCode } : {}),
    ...(row.stockAccountId ? { stockAccountId: row.stockAccountId } : {}),
  };
}

const clean = (value?: string) => (value?.trim() ? value.trim() : null);

/**
 * Product categories of the company: one list for every admin and device. Products keep their
 * category as text, so changing or deleting a category here never touches a product.
 */
@Injectable()
export class ProductCategoriesService {
  constructor(private readonly prisma: PrismaService) {}

  /**
   * The live categories, in order. A company that has never had any gets the starter list
   * first; one that deleted them all keeps an empty list.
   */
  async list(user: RequestUser): Promise<ProductCategoryView[]> {
    const companyId = requireCompanyId(user);
    let rows = await this.live(companyId);
    if (rows.length === 0 && (await this.prisma.productCategory.count({ where: { companyId } })) === 0) {
      await this.addMissing(user, STARTER_CATEGORIES);
      rows = await this.live(companyId);
    }
    return rows.map(view);
  }

  async create(user: RequestUser, dto: CreateProductCategoryDto): Promise<ProductCategoryView> {
    const companyId = requireCompanyId(user);
    const name = dto.name.trim();
    const rows = await this.live(companyId);
    if (rows.some((r) => r.name.toLowerCase() === name.toLowerCase())) throw new ConflictException('A category with this name already exists');
    const code = (clean(dto.code) ?? codeFromName(name)).toUpperCase();
    if (rows.some((r) => r.code.toUpperCase() === code)) throw new ConflictException('A category with this code already exists');
    const skuPrefix = (clean(dto.skuPrefix) ?? skuPrefixFromName(name, rows.map((r) => r.skuPrefix))).toUpperCase();
    const sortOrder = rows.reduce((max, r) => Math.max(max, r.sortOrder), -1) + 1;
    const stockAccountId = await this.stockAccountOf(companyId, dto.stockAccountId);
    try {
      const row = await this.prisma.productCategory.create({
        data: { companyId, name, code, skuPrefix, description: clean(dto.description), defaultHsnCode: clean(dto.defaultHsnCode), stockAccountId, sortOrder, createdById: user.id, updatedById: user.id },
      });
      return view(row);
    } catch (error) {
      // Two people adding the same name at once: the partial unique index has the last word.
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') throw new ConflictException('A category with this name or code already exists');
      throw error;
    }
  }

  async update(user: RequestUser, id: string, dto: UpdateProductCategoryDto): Promise<ProductCategoryView> {
    const companyId = requireCompanyId(user);
    const row = await this.prisma.productCategory.findFirst({ where: { id, companyId, deletedAt: null } });
    if (!row) throw new NotFoundException('Category not found');
    const others = (await this.live(companyId)).filter((r) => r.id !== id);
    const name = dto.name !== undefined ? dto.name.trim() : row.name;
    const code = dto.code !== undefined ? (clean(dto.code) ?? row.code).toUpperCase() : row.code;
    if (others.some((r) => r.name.toLowerCase() === name.toLowerCase())) throw new ConflictException('A category with this name already exists');
    if (others.some((r) => r.code.toUpperCase() === code.toUpperCase())) throw new ConflictException('A category with this code already exists');
    // The account is only touched when the update names it; null clears the mapping (Stock In Hand takes the category again).
    const stockAccountId = dto.stockAccountId !== undefined ? await this.stockAccountOf(companyId, dto.stockAccountId) : undefined;
    const updated = await this.prisma.productCategory.update({
      where: { id },
      data: {
        name,
        code,
        ...(dto.skuPrefix !== undefined ? { skuPrefix: (clean(dto.skuPrefix) ?? row.skuPrefix).toUpperCase() } : {}),
        ...(dto.description !== undefined ? { description: clean(dto.description) } : {}),
        ...(dto.defaultHsnCode !== undefined ? { defaultHsnCode: clean(dto.defaultHsnCode) } : {}),
        ...(stockAccountId !== undefined ? { stockAccountId } : {}),
        updatedById: user.id,
      },
    });
    return view(updated);
  }

  /** Stops offering the category for new products. Products already in it keep it. */
  async remove(user: RequestUser, id: string): Promise<{ id: string }> {
    const companyId = requireCompanyId(user);
    const { count } = await this.prisma.productCategory.updateMany({ where: { id, companyId, deletedAt: null }, data: { deletedAt: new Date(), updatedById: user.id } });
    if (count === 0) throw new NotFoundException('Category not found');
    return { id };
  }

  /**
   * Adds the categories whose names the company has not used yet (live or deleted), keeping
   * their codes and prefixes where free. Used once per browser to bring over a list that lived
   * in that browser; safe to repeat.
   */
  async import(user: RequestUser, categories: CreateProductCategoryDto[]): Promise<{ added: number; categories: ProductCategoryView[] }> {
    const companyId = requireCompanyId(user);
    const added = await this.addMissing(user, categories);
    return { added, categories: (await this.live(companyId)).map(view) };
  }

  private live(companyId: string) {
    return this.prisma.productCategory.findMany({ where: { companyId, deletedAt: null }, orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }] });
  }

  private async addMissing(user: RequestUser, categories: CreateProductCategoryDto[]): Promise<number> {
    const companyId = requireCompanyId(user);
    const existing = await this.prisma.productCategory.findMany({ where: { companyId }, select: { name: true, code: true, skuPrefix: true, sortOrder: true, deletedAt: true } });
    const names = new Set(existing.map((e) => e.name.toLowerCase()));
    const codes = new Set(existing.filter((e) => !e.deletedAt).map((e) => e.code.toUpperCase()));
    const prefixes = new Set(existing.filter((e) => !e.deletedAt).map((e) => e.skuPrefix.toUpperCase()));
    let sortOrder = existing.reduce((max, e) => Math.max(max, e.sortOrder), -1);
    const data: Prisma.ProductCategoryCreateManyInput[] = [];
    const checkedAccounts = new Map<string, string | null>();
    for (const entry of categories) {
      const name = entry.name?.trim();
      if (!name || names.has(name.toLowerCase())) continue;
      let code = (clean(entry.code) ?? codeFromName(name)).toUpperCase().slice(0, 12);
      for (let i = 2; codes.has(code); i += 1) code = `${code.slice(0, 10)}${i}`;
      let skuPrefix = (clean(entry.skuPrefix) ?? '').toUpperCase().slice(0, 8);
      if (!skuPrefix || prefixes.has(skuPrefix)) skuPrefix = skuPrefixFromName(name, prefixes);
      const hsn = clean(entry.defaultHsnCode);
      // Categories mostly share a stock account: each one is checked once.
      const accountKey = entry.stockAccountId ?? '';
      if (!checkedAccounts.has(accountKey)) checkedAccounts.set(accountKey, await this.stockAccountOf(companyId, entry.stockAccountId));
      const stockAccountId = checkedAccounts.get(accountKey) ?? null;
      names.add(name.toLowerCase());
      codes.add(code);
      prefixes.add(skuPrefix);
      sortOrder += 1;
      data.push({
        companyId,
        name: name.slice(0, 80),
        code,
        skuPrefix,
        description: clean(entry.description)?.slice(0, 200) ?? null,
        defaultHsnCode: hsn && /^(\d{4}|\d{6}|\d{8})$/.test(hsn) ? hsn : null,
        stockAccountId,
        sortOrder,
        createdById: user.id,
        updatedById: user.id,
      });
    }
    if (data.length === 0) return 0;
    const { count } = await this.prisma.productCategory.createMany({ data, skipDuplicates: true });
    return count;
  }

  /** The account a category's stock posts to: an active, postable Stock account of the company's chart (null: Stock In Hand takes it). */
  private async stockAccountOf(companyId: string, accountId?: string | null): Promise<string | null> {
    if (accountId === null || accountId === undefined) return null;
    const account = await this.prisma.glAccount.findFirst({
      where: { id: accountId, companyId, accountType: GlAccountType.STOCK, isGroup: false, isActive: true, isFrozen: false },
      select: { id: true },
    });
    if (!account) throw new BadRequestException('The stock account must be an active, postable Stock account of the chart of accounts');
    return accountId;
  }
}
