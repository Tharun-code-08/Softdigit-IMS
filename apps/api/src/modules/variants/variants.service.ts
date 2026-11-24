import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import type { RequestUser } from '../../common/types/request-user';
import { requireCompanyId } from '../../common/utils/shop-scope';
import { PrismaService } from '../../prisma/prisma.service';
import { ProductsService } from '../products/products.service';
import type { AddValuesDto, AttributeValueDto, CreateAttributeDto, GenerateVariantsDto } from './dto/variants.dto';

/** The most variants one generation makes. */
export const MAX_VARIANTS = 200;

/** A value's SKU code: as given, else the value's letters and digits (Red → RED, X-Large → XLARGE). */
export const valueCode = (v: AttributeValueDto) => (v.code ?? v.value).replace(/[^A-Za-z0-9]/g, '').toUpperCase().slice(0, 12) || 'V';

/** Every combination of the lists, in order (Size × Colour). */
export function combinations<T>(lists: T[][]): T[][] {
  return lists.reduce<T[][]>((acc, list) => acc.flatMap((combo) => list.map((item) => [...combo, item])), [[]]);
}

/**
 * B3.2: item variants. Attributes (Size, Colour) with values; a template product groups its variants, each an
 * ordinary product (its own code, stock and prices) with one value per attribute. The generator makes the
 * combinations a template lacks, through the normal product create (plan limits, plants, audit), copying the
 * template's details, plants and units.
 */
@Injectable()
export class VariantsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly products: ProductsService,
  ) {}

  listAttributes(user: RequestUser) {
    return this.prisma.productAttribute.findMany({
      where: { companyId: requireCompanyId(user) },
      include: { values: { orderBy: [{ sortOrder: 'asc' }, { value: 'asc' }] } },
      orderBy: { name: 'asc' },
    });
  }

  async createAttribute(user: RequestUser, dto: CreateAttributeDto) {
    const companyId = requireCompanyId(user);
    const values = this.cleanValues(dto.values);
    try {
      return await this.prisma.productAttribute.create({
        data: { companyId, name: dto.name.trim(), values: { create: values.map((v, i) => ({ companyId, value: v.value, code: valueCode(v), sortOrder: i })) } },
        include: { values: { orderBy: { sortOrder: 'asc' } } },
      });
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') throw new BadRequestException(`There is already an attribute called ${dto.name.trim()}`);
      throw error;
    }
  }

  async addValues(user: RequestUser, attributeId: string, dto: AddValuesDto) {
    const attribute = await this.attribute(user, attributeId);
    const values = this.cleanValues(dto.values);
    const start = await this.prisma.productAttributeValue.count({ where: { attributeId } });
    await this.prisma.productAttributeValue.createMany({
      data: values.map((v, i) => ({ companyId: attribute.companyId, attributeId, value: v.value, code: valueCode(v), sortOrder: start + i })),
      skipDuplicates: true,
    });
    return this.prisma.productAttribute.findUniqueOrThrow({ where: { id: attributeId }, include: { values: { orderBy: [{ sortOrder: 'asc' }, { value: 'asc' }] } } });
  }

  async removeValue(user: RequestUser, valueId: string) {
    const value = await this.prisma.productAttributeValue.findFirst({ where: { id: valueId, companyId: requireCompanyId(user) } });
    if (!value) throw new NotFoundException('Attribute value not found');
    if (await this.prisma.productVariantValue.count({ where: { valueId } })) throw new BadRequestException(`Variants are ${value.value}; it stays while they do`);
    await this.prisma.productAttributeValue.delete({ where: { id: valueId } });
    return { id: valueId, deleted: true };
  }

  async removeAttribute(user: RequestUser, attributeId: string) {
    const attribute = await this.attribute(user, attributeId);
    if (await this.prisma.productVariantValue.count({ where: { attributeId } })) throw new BadRequestException(`Variants vary by ${attribute.name}; it stays while they do`);
    await this.prisma.productAttribute.delete({ where: { id: attributeId } });
    return { id: attributeId, deleted: true };
  }

  /** A product's place among variants: a template's variants, or a variant's template and values. */
  async variants(user: RequestUser, productId: string, shopId?: string) {
    const product = await this.product(user, productId);
    const values = { select: { attribute: { select: { id: true, name: true } }, value: { select: { id: true, value: true, code: true, sortOrder: true } } }, orderBy: { attribute: { name: 'asc' as const } } };
    const [template, variants, own] = await Promise.all([
      product.templateId ? this.prisma.product.findUnique({ where: { id: product.templateId }, select: { id: true, productCode: true, description: true } }) : null,
      product.isTemplate
        ? this.prisma.product.findMany({ where: { templateId: product.id }, select: { id: true, productCode: true, description: true, isActive: true, sellingPrice: true, purchasePrice: true, variantValues: values }, orderBy: { productCode: 'asc' } })
        : [],
      this.prisma.productVariantValue.findMany({ where: { productId }, ...values }),
    ]);
    // B3.2b: each variant's stock, for the grid orders and the till pick from.
    const stock = variants.length ? await this.products.stockByProduct(user, variants.map((v) => v.id), shopId) : new Map<string, number>();
    return { productId, isTemplate: product.isTemplate, template, values: own, variants: variants.map((v) => ({ ...v, stock: stock.get(v.id) ?? 0 })) };
  }

  /** Makes the combinations of these values the template has no variant for yet. */
  async generate(user: RequestUser, templateId: string, dto: GenerateVariantsDto) {
    const companyId = requireCompanyId(user);
    const template = await this.prisma.product.findFirst({
      where: { id: templateId, companyId },
      include: { plants: { where: { isActive: true } }, units: true, variantValues: true },
    });
    if (!template) throw new NotFoundException('Product not found');
    if (template.templateId) throw new BadRequestException('A variant cannot have variants of its own');
    const attributeIds = dto.attributes.map((a) => a.attributeId);
    if (new Set(attributeIds).size !== attributeIds.length) throw new BadRequestException('An attribute is listed twice');
    const attributes = await this.prisma.productAttribute.findMany({ where: { id: { in: attributeIds }, companyId }, include: { values: true } });
    if (attributes.length !== attributeIds.length) throw new BadRequestException('Every attribute must be one of this company’s');
    const lists = dto.attributes.map((given) => {
      const attribute = attributes.find((a) => a.id === given.attributeId)!;
      return [...new Set(given.valueIds)].map((id) => {
        const value = attribute.values.find((v) => v.id === id);
        if (!value) throw new BadRequestException(`A value given for ${attribute.name} is not one of its values`);
        return { attribute, value };
      });
    });
    const combos = combinations(lists);
    if (combos.length > MAX_VARIANTS) throw new BadRequestException(`That makes ${combos.length} variants; make at most ${MAX_VARIANTS} at a time`);

    // The template's variants vary by one set of attributes.
    const existing = await this.prisma.product.findMany({ where: { templateId }, select: { productCode: true, variantValues: { select: { attributeId: true, valueId: true } } } });
    const wanted = [...attributeIds].sort().join(',');
    const used = existing[0] ? [...new Set(existing[0].variantValues.map((v) => v.attributeId))].sort().join(',') : null;
    if (used !== null && used !== wanted) throw new BadRequestException('This template’s variants vary by other attributes; generate with the same ones');
    const signature = (pairs: { attributeId: string; valueId: string }[]) => pairs.map((p) => `${p.attributeId}:${p.valueId}`).sort().join('|');
    const have = new Set(existing.map((v) => signature(v.variantValues)));
    const missing = combos.filter((combo) => !have.has(signature(combo.map((c) => ({ attributeId: c.attribute.id, valueId: c.value.id })))));

    const planned = missing.map((combo) => ({
      combo,
      productCode: `${template.productCode}-${combo.map((c) => c.value.code).join('-')}`.toUpperCase().slice(0, 40),
      description: `${template.description} (${combo.map((c) => c.value.value).join(', ')})`.slice(0, 200),
    }));
    const taken = await this.prisma.product.findMany({ where: { companyId, productCode: { in: planned.map((p) => p.productCode) } }, select: { productCode: true } });
    if (taken.length) throw new BadRequestException(`These product codes are already in use: ${taken.map((t) => t.productCode).join(', ')}`);
    if (new Set(planned.map((p) => p.productCode)).size !== planned.length) throw new BadRequestException('Two variants would get the same product code; give the values distinct codes');

    if (!template.isTemplate) await this.prisma.product.update({ where: { id: templateId }, data: { isTemplate: true } });
    for (const plan of planned) {
      // The normal create: the plan's product limit, the plants and the audit apply to each variant.
      const created = await this.products.create(user, {
        productCode: plan.productCode,
        description: plan.description,
        uom: template.uom,
        category: template.category,
        hsnCode: template.hsnCode,
        materialGroup: template.materialGroup,
        drawingReference: template.drawingReference,
        brand: template.brand,
        taxPreference: template.taxPreference,
        gstRate: Number(template.gstRate),
        purchasePrice: Number(template.purchasePrice),
        sellingPrice: Number(template.sellingPrice),
        mrp: template.mrp === null ? null : Number(template.mrp),
        isActive: true,
        plants: template.plants.map((p) => ({
          shopId: p.shopId,
          storageLocationId: p.storageLocationId ?? undefined,
          openingStock: 0,
          minStockLevel: Number(p.minStockLevel),
          maxStockLevel: p.maxStockLevel === null ? undefined : Number(p.maxStockLevel),
          reorderQty: p.reorderQty === null ? undefined : Number(p.reorderQty),
        })),
      } as never);
      await this.prisma.$transaction([
        this.prisma.product.update({ where: { id: created.id }, data: { templateId } }),
        this.prisma.productVariantValue.createMany({ data: plan.combo.map((c) => ({ companyId, productId: created.id, attributeId: c.attribute.id, valueId: c.value.id })) }),
        // A variant comes in the template's units too (a box of 12).
        this.prisma.productUom.createMany({
          data: template.units.map((u) => ({ companyId, productId: created.id, uomId: u.uomId, factor: u.factor, isPurchaseDefault: u.isPurchaseDefault, isSalesDefault: u.isSalesDefault })),
        }),
      ]);
    }
    return { created: planned.length, ...(await this.variants(user, templateId)) };
  }

  private cleanValues(values: AttributeValueDto[]) {
    const cleaned = values.map((v) => ({ value: v.value.trim(), code: v.code?.trim() })).filter((v) => v.value);
    const names = cleaned.map((v) => v.value.toLowerCase());
    if (new Set(names).size !== names.length) throw new BadRequestException('A value is listed twice');
    return cleaned;
  }

  private async attribute(user: RequestUser, id: string) {
    const attribute = await this.prisma.productAttribute.findFirst({ where: { id, companyId: requireCompanyId(user) } });
    if (!attribute) throw new NotFoundException('Attribute not found');
    return attribute;
  }

  private async product(user: RequestUser, id: string) {
    const product = await this.prisma.product.findFirst({ where: { id, companyId: requireCompanyId(user) }, select: { id: true, isTemplate: true, templateId: true } });
    if (!product) throw new NotFoundException('Product not found');
    return product;
  }
}
