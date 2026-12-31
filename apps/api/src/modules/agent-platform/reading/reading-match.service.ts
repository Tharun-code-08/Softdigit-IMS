import { Injectable } from '@nestjs/common';
import { PrismaService } from '@/prisma/prisma.service';
import { matchReading } from './reading-match';
import type { ParsedReading } from './reading.schema';
import type { MatchedReading } from './reading.types';

/** Matches a reading to this workspace's products, learned names, suppliers and customers. Call inside the company's context. */
@Injectable()
export class ReadingMatchService {
  constructor(private readonly prisma: PrismaService) {}

  async match(companyId: string, parsed: ParsedReading, options: { /** Typed by a person, who means the only product that fits. */ typed?: boolean } = {}): Promise<MatchedReading> {
    const [products, aliases, suppliers, customers] = await Promise.all([
      this.prisma.product.findMany({
        where: { companyId, isActive: true, isTemplate: false },
        select: { id: true, productCode: true, description: true, uom: true, gstRate: true, barcodes: { select: { barcode: true } } },
        take: 20_000,
      }),
      this.prisma.whatsAppIntakeProductAlias.findMany({ where: { companyId }, select: { supplierKey: true, aliasKey: true, productId: true } }),
      this.prisma.supplier.findMany({ where: { companyId, isActive: true }, select: { id: true, supplierName: true, taxId: true, phone: true } }),
      this.prisma.customer.findMany({ where: { shop: { companyId }, isActive: true }, select: { id: true, customerName: true, taxId: true, phone: true } }),
    ]);
    return matchReading(parsed, {
      products: products.map((p) => ({ ...p, gstRate: Number(p.gstRate), barcodes: p.barcodes.map((b) => b.barcode) })),
      aliases,
      suppliers: suppliers.map((s) => ({ id: s.id, name: s.supplierName, gstin: s.taxId, phone: s.phone })),
      customers: customers.map((c) => ({ id: c.id, name: c.customerName, gstin: c.taxId, phone: c.phone })),
    }, options);
  }
}
