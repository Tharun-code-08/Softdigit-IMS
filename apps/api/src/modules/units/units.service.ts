import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import type { RequestUser } from '../../common/types/request-user';
import { requireCompanyId } from '../../common/utils/shop-scope';
import { companyIsGuestHouse } from '../../common/business-template';
import { PrismaService } from '../../prisma/prisma.service';
import type { CreateUomDto, SaveProductUnitsDto, UpdateUomDto } from './dto/units.dto';

/** The standard units (GST unit quantity codes), added in one go. */
export const STANDARD_UOMS: { code: string; name: string; wholeNumber: boolean }[] = [
  { code: 'NOS', name: 'Numbers', wholeNumber: true },
  { code: 'PCS', name: 'Pieces', wholeNumber: true },
  { code: 'BOX', name: 'Boxes', wholeNumber: true },
  { code: 'CTN', name: 'Cartons', wholeNumber: true },
  { code: 'PAC', name: 'Packs', wholeNumber: true },
  { code: 'BAG', name: 'Bags', wholeNumber: true },
  { code: 'BTL', name: 'Bottles', wholeNumber: true },
  { code: 'PRS', name: 'Pairs', wholeNumber: true },
  { code: 'SET', name: 'Sets', wholeNumber: true },
  { code: 'ROL', name: 'Rolls', wholeNumber: true },
  { code: 'DOZ', name: 'Dozens', wholeNumber: false },
  { code: 'KGS', name: 'Kilograms', wholeNumber: false },
  { code: 'GMS', name: 'Grams', wholeNumber: false },
  { code: 'TON', name: 'Tonnes', wholeNumber: false },
  { code: 'LTR', name: 'Litres', wholeNumber: false },
  { code: 'MLT', name: 'Millilitres', wholeNumber: false },
  { code: 'MTR', name: 'Metres', wholeNumber: false },
  { code: 'CMS', name: 'Centimetres', wholeNumber: false },
];

/** A unit code as stored and compared: trimmed, upper case. */
export const unitCode = (code: string | null | undefined) => (code ?? '').trim().toUpperCase();

type Db = Prisma.TransactionClient | PrismaService;

/**
 * Weight and volume units that convert by themselves: each code's size in the family's smallest unit (grams,
 * millilitres). A product kept in one of them can be bought or sold in the others with no setup (kg <-> g, l <-> ml).
 */
const MEASURE_FAMILIES: { offer: { code: string; name: string }[]; size: Record<string, number> }[] = [
  {
    offer: [{ code: 'KG', name: 'Kilograms' }, { code: 'G', name: 'Grams' }],
    size: { KG: 1000, KGS: 1000, KILOGRAM: 1000, KILOGRAMS: 1000, G: 1, GM: 1, GMS: 1, GRAM: 1, GRAMS: 1 },
  },
  {
    offer: [{ code: 'L', name: 'Litres' }, { code: 'ML', name: 'Millilitres' }],
    size: { L: 1000, LTR: 1000, LITRE: 1000, LITRES: 1000, LITER: 1000, LITERS: 1000, ML: 1, MLT: 1, MILLILITRE: 1, MILLILITRES: 1 },
  },
];

/** Which weight or volume family a unit code is in (0 weight, 1 volume) and its size in that family's smallest unit; null for any other unit. */
export function measureOf(code: string | null | undefined): { family: number; size: number } | null {
  const c = unitCode(code);
  const family = MEASURE_FAMILIES.findIndex((f) => f.size[c] !== undefined);
  return family < 0 ? null : { family, size: MEASURE_FAMILIES[family]!.size[c]! };
}

export type BuiltInUnit = { code: string; name: string; factor: number };

/**
 * The units a product kept in `stockUnit` converts to by itself, with the stock units one holds (a gram of a product
 * kept in kg: 0.001). Leaves out the stock unit's own size and any code in `except` (a unit set up on the product).
 */
export function builtInUnits(stockUnit: string | null | undefined, except: Iterable<string> = []): BuiltInUnit[] {
  const stock = unitCode(stockUnit);
  const family = MEASURE_FAMILIES.find((f) => f.size[stock] !== undefined);
  if (!family) return [];
  const skip = new Set([...except].map(unitCode));
  return family.offer
    .filter((u) => family.size[u.code] !== family.size[stock] && !skip.has(u.code))
    .map((u) => ({ ...u, factor: family.size[u.code] / family.size[stock] }));
}

/**
 * B3.1: units of measure. A product's own unit is its stock unit (the stock ledger is kept in it); it can also be
 * bought or sold in other units, each holding a number of stock units (a box of 12 pieces). Documents convert to
 * the stock unit (B3.1b, B3.1c).
 */
@Injectable()
export class UnitsService {
  constructor(private readonly prisma: PrismaService) {}

  list(user: RequestUser) {
    return this.prisma.uom.findMany({ where: { companyId: requireCompanyId(user) }, orderBy: [{ isActive: 'desc' }, { code: 'asc' }] });
  }

  async create(user: RequestUser, dto: CreateUomDto) {
    const companyId = requireCompanyId(user);
    const code = unitCode(dto.code);
    try {
      return await this.prisma.uom.create({ data: { companyId, code, name: dto.name.trim(), wholeNumber: dto.wholeNumber ?? false } });
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') throw new BadRequestException(`The unit ${code} already exists`);
      throw error;
    }
  }

  async update(user: RequestUser, id: string, dto: UpdateUomDto) {
    const uom = await this.prisma.uom.findFirst({ where: { id, companyId: requireCompanyId(user) } });
    if (!uom) throw new NotFoundException('Unit not found');
    return this.prisma.uom.update({ where: { id }, data: { name: dto.name?.trim(), wholeNumber: dto.wholeNumber, isActive: dto.isActive } });
  }

  /** Adds the standard units, and the stock units the company's products already use, that it doesn't have yet. */
  async addStandard(user: RequestUser) {
    const companyId = requireCompanyId(user);
    const used = await this.prisma.product.findMany({ where: { companyId }, distinct: ['uom'], select: { uom: true } });
    const standard = new Map(STANDARD_UOMS.map((u) => [u.code, u]));
    const extra = used
      .map((p) => unitCode(p.uom))
      .filter((code) => code && code.length <= 20 && !standard.has(code))
      .map((code) => ({ code, name: code, wholeNumber: false }));
    const { count } = await this.prisma.uom.createMany({ data: [...STANDARD_UOMS, ...extra].map((u) => ({ ...u, companyId })), skipDuplicates: true });
    return { added: count, units: await this.list(user) };
  }

  /** A product's stock unit and its other units. */
  async productUnits(user: RequestUser, productId: string) {
    const product = await this.product(user, productId);
    const units = await this.prisma.productUom.findMany({ where: { productId }, include: { uom: true }, orderBy: { factor: 'asc' } });
    // kg <-> g and l <-> ml with no setup, on the Guest house template only.
    const builtIn = builtInUnits(product.uom).length && (await companyIsGuestHouse(this.prisma, requireCompanyId(user))) ? builtInUnits(product.uom, units.map((u) => u.uom.code)) : [];
    return { productId, stockUnit: unitCode(product.uom), units, builtIn };
  }

  /** Replaces a product's other units. */
  async saveProductUnits(user: RequestUser, productId: string, dto: SaveProductUnitsDto) {
    const companyId = requireCompanyId(user);
    const product = await this.product(user, productId);
    const stock = unitCode(product.uom);
    const ids = dto.units.map((u) => u.uomId);
    if (new Set(ids).size !== ids.length) throw new BadRequestException('A unit is listed twice');
    if (dto.units.filter((u) => u.isPurchaseDefault).length > 1) throw new BadRequestException('Only one unit can be the purchase default');
    if (dto.units.filter((u) => u.isSalesDefault).length > 1) throw new BadRequestException('Only one unit can be the sales default');
    const uoms = await this.prisma.uom.findMany({ where: { companyId, OR: [{ id: { in: ids } }, { code: stock }] } });
    const byId = new Map(uoms.map((u) => [u.id, u]));
    const current = new Set((await this.prisma.productUom.findMany({ where: { productId }, select: { uomId: true } })).map((u) => u.uomId));
    // A stock unit counted in whole numbers (a piece) can't be split, so another unit holds a whole number of it.
    const wholeStock = uoms.find((u) => u.code === stock)?.wholeNumber ?? false;
    for (const unit of dto.units) {
      const uom = byId.get(unit.uomId);
      if (!uom) throw new BadRequestException('A unit must be one of this company’s units');
      if (!uom.isActive && !current.has(uom.id)) throw new BadRequestException(`The unit ${uom.code} is switched off`);
      if (uom.code === stock) throw new BadRequestException(`${uom.code} is the product’s stock unit`);
      if (!(unit.factor > 0)) throw new BadRequestException(`One ${uom.code} must hold more than zero ${stock}`);
      if (wholeStock && !Number.isInteger(unit.factor)) throw new BadRequestException(`${stock} is counted in whole numbers, so one ${uom.code} must hold a whole number of them`);
    }
    // B3.1d: a unit with barcodes on it stays until they are removed.
    const kept = new Set(ids);
    const labelled = await this.prisma.productBarcode.findMany({ where: { productId, uomId: { not: null } }, select: { uomId: true, uom: { select: { code: true } } } });
    const dropped = labelled.find((b) => b.uomId && !kept.has(b.uomId));
    if (dropped) throw new BadRequestException(`${dropped.uom?.code ?? 'That unit'} has barcodes on it; remove them before removing the unit`);
    await this.prisma.$transaction(async (tx) => {
      await tx.productUom.deleteMany({ where: { productId } });
      if (dto.units.length) {
        await tx.productUom.createMany({
          data: dto.units.map((u) => ({ companyId, productId, uomId: u.uomId, factor: new Prisma.Decimal(u.factor), isPurchaseDefault: !!u.isPurchaseDefault, isSalesDefault: !!u.isSalesDefault })),
        });
      }
    });
    return this.productUnits(user, productId);
  }

  /**
   * For documents: each product's units by code, with the stock units one holds (its stock unit holds 1).
   * B3.1b and B3.1c convert document quantities with these.
   */
  async factors(db: Db, productIds: string[]): Promise<Map<string, Map<string, Prisma.Decimal>>> {
    const ids = [...new Set(productIds)];
    if (!ids.length) return new Map();
    const products = await db.product.findMany({ where: { id: { in: ids } }, select: { id: true, uom: true, companyId: true, units: { select: { factor: true, uom: { select: { code: true } } } } } });
    // kg <-> g and l <-> ml convert by themselves on the Guest house template only (asked only when a product is kept in one).
    const measured = products.find((p) => builtInUnits(p.uom).length);
    const guestHouse = measured ? await companyIsGuestHouse(db, measured.companyId) : false;
    return new Map(
      products.map((p) => [
        p.id,
        new Map<string, Prisma.Decimal>([
          [unitCode(p.uom), new Prisma.Decimal(1)],
          // kg <-> g and l <-> ml with no setup; a unit set up on the product wins.
          ...(guestHouse ? builtInUnits(p.uom, p.units.map((u) => u.uom.code)) : []).map((u) => [u.code, new Prisma.Decimal(u.factor)] as [string, Prisma.Decimal]),
          ...p.units.map((u) => [u.uom.code, u.factor] as [string, Prisma.Decimal]),
        ]),
      ]),
    );
  }

  private async product(user: RequestUser, productId: string) {
    const product = await this.prisma.product.findFirst({ where: { id: productId, companyId: requireCompanyId(user) }, select: { id: true, uom: true } });
    if (!product) throw new NotFoundException('Product not found');
    return product;
  }
}

/** A quantity in a unit, in stock units (rounded to the ledger's 3 decimals). */
export function toStockQuantity(quantity: Prisma.Decimal | number | string, factor: Prisma.Decimal | number | string) {
  return new Prisma.Decimal(quantity).mul(factor).toDecimalPlaces(3, Prisma.Decimal.ROUND_HALF_UP);
}
