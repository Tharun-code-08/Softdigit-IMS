import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma, SerialNumberStatus } from '@prisma/client';
import { ModuleAccessService } from '../../common/config/module-access.service';
import type { RequestUser } from '../../common/types/request-user';
import { verifyShopInTenant } from '../../common/utils/shop-access';
import { assertShopScope, requireCompanyId, shopIdsForUser } from '../../common/utils/shop-scope';
import { PrismaService } from '../../prisma/prisma.service';
import type { ListSerialNumbersDto, UpdateSerialNumberDto } from './dto/serial-number.dto';

/** The longest a serial may be (the column is VARCHAR(100)). */
export const MAX_SERIAL_LENGTH = 100;

/** Serials as entered: trimmed, blanks dropped. */
export function cleanSerials(values: readonly (string | null | undefined)[] | null | undefined): string[] {
  return (values ?? []).map((v) => String(v ?? '').trim()).filter(Boolean);
}

/** The serials a receipt line brings in: its list, or (one unit) its single serial field from before B3.7a. */
export function lineSerials(line: { serialNumbers?: string[] | null; serialNumber?: string | null; quantity: Prisma.Decimal | number }): string[] {
  const listed = cleanSerials(line.serialNumbers);
  if (listed.length) return listed;
  const single = cleanSerials([line.serialNumber]);
  return single.length && new Prisma.Decimal(line.quantity).eq(1) ? single : [];
}

/** The day `months` after `date` (the last day of a shorter month: 31 Jan + 1 month = 28/29 Feb). */
export function addMonths(date: Date, months: number): Date {
  const y = date.getUTCFullYear();
  const m = date.getUTCMonth() + months;
  const target = new Date(Date.UTC(y, m, 1));
  const lastDay = new Date(Date.UTC(target.getUTCFullYear(), target.getUTCMonth() + 1, 0)).getUTCDate();
  target.setUTCDate(Math.min(date.getUTCDate(), lastDay));
  return target;
}

const DETAIL = {
  product: { select: { id: true, productCode: true, description: true, warrantyMonths: true } },
  shop: { select: { id: true, shopName: true } },
  storageLocation: { select: { id: true, code: true, name: true } },
  grItem: { select: { id: true, header: { select: { id: true, grNumber: true, grDate: true, supplierName: true } } } },
  customer: { select: { id: true, customerName: true } },
} satisfies Prisma.SerialNumberInclude;

type ReceiptLine = { id: string; productId: string; quantity: Prisma.Decimal; serialNumbers: string[]; serialNumber: string | null; storageLocationId: string | null };

/**
 * B3.7a: serial numbers (module `serials`). A serialised product's units are received with one serial each; every
 * change of a serial is kept as an event (its history). Sales, returns, transfers and scrapping follow in B3.7b.
 */
@Injectable()
export class SerialNumbersService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly modules: ModuleAccessService,
  ) {}

  async enabled(companyId: string, shopId: string | null): Promise<boolean> {
    return this.modules.isEnabled(companyId, shopId, 'serials');
  }

  /**
   * Checks a receipt's serials before it posts (module on): a serialised product's line needs one serial per unit
   * (a whole quantity), each new to the product or back from the supplier, none twice. Returns the lines to record.
   */
  async checkReceipt(tx: Prisma.TransactionClient, companyId: string, lines: ReceiptLine[]): Promise<{ line: ReceiptLine; serials: string[] }[]> {
    const products = await tx.product.findMany({
      where: { id: { in: [...new Set(lines.map((l) => l.productId))] }, isSerialised: true },
      select: { id: true, productCode: true },
    });
    const code = new Map(products.map((p) => [p.id, p.productCode]));
    const out: { line: ReceiptLine; serials: string[] }[] = [];
    const seen = new Set<string>();
    lines.forEach((line, index) => {
      const productCode = code.get(line.productId);
      if (!productCode) return;
      const what = `Line ${index + 1} (${productCode})`;
      const qty = new Prisma.Decimal(line.quantity);
      if (!qty.isInteger()) throw new BadRequestException(`${what}: a serialised product is received in whole units`);
      const serials = lineSerials(line);
      if (serials.length !== qty.toNumber()) {
        throw new BadRequestException(`${what}: enter ${qty.toNumber()} serial number${qty.eq(1) ? '' : 's'}, one per unit received (${serials.length} entered)`);
      }
      for (const serial of serials) {
        if (serial.length > MAX_SERIAL_LENGTH) throw new BadRequestException(`${what}: serial ${serial.slice(0, 20)}… is longer than ${MAX_SERIAL_LENGTH} characters`);
        const key = `${line.productId}:${serial.toUpperCase()}`;
        if (seen.has(key)) throw new BadRequestException(`${what}: serial ${serial} is entered twice`);
        seen.add(key);
      }
      out.push({ line, serials });
    });
    if (!out.length) return out;
    const existing = await tx.serialNumber.findMany({
      where: { companyId, OR: out.map(({ line, serials }) => ({ productId: line.productId, serial: { in: serials, mode: 'insensitive' } })) },
      select: { serial: true, status: true, product: { select: { productCode: true } } },
    });
    const blocking = existing.find((e) => e.status !== SerialNumberStatus.RETURNED);
    if (blocking) {
      const state = blocking.status === SerialNumberStatus.IN_STOCK ? 'is already in stock' : blocking.status === SerialNumberStatus.SOLD ? 'was sold' : 'was scrapped';
      throw new BadRequestException(`Serial ${blocking.serial} of ${blocking.product.productCode} ${state}`);
    }
    return out;
  }

  /** Records a posted receipt line's serials in stock at its shop and location (a serial back from the supplier is reused). */
  async receive(
    tx: Prisma.TransactionClient,
    args: { companyId: string; shopId: string; userId: string | null; grId: string; grNumber: string; line: ReceiptLine; serials: string[] },
  ) {
    const { companyId, shopId, line } = args;
    const returned = await tx.serialNumber.findMany({
      where: { companyId, productId: line.productId, serial: { in: args.serials, mode: 'insensitive' }, status: SerialNumberStatus.RETURNED },
      select: { id: true, serial: true },
    });
    const back = new Map(returned.map((r) => [r.serial.toUpperCase(), r.id]));
    for (const serial of args.serials) {
      const data = { shopId, storageLocationId: line.storageLocationId, status: SerialNumberStatus.IN_STOCK, grItemId: line.id };
      const reuse = back.get(serial.toUpperCase());
      const row = reuse
        ? await tx.serialNumber.update({ where: { id: reuse }, data: { ...data, warrantyEnd: null } })
        : await tx.serialNumber.create({ data: { ...data, companyId, productId: line.productId, serial } });
      await tx.serialNumberEvent.create({
        data: { companyId, serialNumberId: row.id, event: 'RECEIVED', status: SerialNumberStatus.IN_STOCK, shopId, documentType: 'GOODS_RECEIPT', documentId: args.grId, documentNumber: args.grNumber, createdById: args.userId },
      });
    }
  }

  /**
   * B3.7b: sells serialised units (module on): a serialised product's quantity must be whole and come with one
   * serial per unit, each in stock at the shop. They become SOLD to the customer on the day, with the product's
   * warranty from then, and a SOLD event naming the document. Returns the serials sold (none for other products).
   */
  async sell(
    tx: Prisma.TransactionClient,
    args: {
      companyId: string;
      shopId: string;
      productId: string;
      quantity: Prisma.Decimal | number;
      serials: readonly string[] | null | undefined;
      customerId: string | null;
      date: Date;
      document: { type: string; id: string; number: string };
      userId: string | null;
      label?: string;
    },
  ): Promise<string[]> {
    const product = await tx.product.findUnique({ where: { id: args.productId }, select: { isSerialised: true, productCode: true, warrantyMonths: true } });
    if (!product?.isSerialised) return [];
    const what = `${args.label ? `${args.label} ` : ''}(${product.productCode})`.trim();
    const qty = new Prisma.Decimal(args.quantity);
    if (!qty.isInteger()) throw new BadRequestException(`${what}: a serialised product is sold in whole units`);
    const serials = cleanSerials(args.serials);
    if (serials.length !== qty.toNumber()) {
      throw new BadRequestException(`${what}: choose ${qty.toNumber()} serial number${qty.eq(1) ? '' : 's'} in stock, one per unit (${serials.length} chosen)`);
    }
    const keys = new Set<string>();
    for (const serial of serials) {
      if (keys.has(serial.toUpperCase())) throw new BadRequestException(`${what}: serial ${serial} is chosen twice`);
      keys.add(serial.toUpperCase());
    }
    const rows = await tx.serialNumber.findMany({
      where: { companyId: args.companyId, productId: args.productId, serial: { in: serials, mode: 'insensitive' } },
      select: { id: true, serial: true, status: true, shopId: true },
    });
    const found = new Map(rows.map((r) => [r.serial.toUpperCase(), r]));
    for (const serial of serials) {
      const row = found.get(serial.toUpperCase());
      if (!row) throw new BadRequestException(`${what}: serial ${serial} was never received`);
      if (row.status !== SerialNumberStatus.IN_STOCK || row.shopId !== args.shopId) {
        throw new BadRequestException(`${what}: serial ${row.serial} is not in stock at this shop`);
      }
    }
    const warrantyEnd = product.warrantyMonths ? addMonths(args.date, product.warrantyMonths) : null;
    for (const serial of serials) {
      const row = found.get(serial.toUpperCase())!;
      // Guarded on IN_STOCK, so two sales of one serial at once cannot both win.
      const sold = await tx.serialNumber.updateMany({
        where: { id: row.id, status: SerialNumberStatus.IN_STOCK },
        data: { status: SerialNumberStatus.SOLD, customerId: args.customerId, soldOn: args.date, warrantyEnd },
      });
      if (sold.count !== 1) throw new BadRequestException(`${what}: serial ${row.serial} was sold meanwhile`);
      await tx.serialNumberEvent.create({
        data: {
          companyId: args.companyId,
          serialNumberId: row.id,
          event: 'SOLD',
          status: SerialNumberStatus.SOLD,
          shopId: args.shopId,
          documentType: args.document.type,
          documentId: args.document.id,
          documentNumber: args.document.number,
          notes: warrantyEnd ? `Warranty until ${warrantyEnd.toISOString().slice(0, 10)}` : null,
          createdById: args.userId,
        },
      });
    }
    // In the order given, as each serial is stored (not the database's row order, which can change).
    return serials.map((serial) => found.get(serial.toUpperCase())!.serial);
  }

  /**
   * B3.7c: moves serialised units for a return or a write-off (module on): one serial per unit (a whole quantity),
   * each in one of the `from` statuses (and at `fromShopId`, when given), into the `to` status, with an event naming
   * the document. Returns the serials moved (none for other products).
   */
  async move(
    tx: Prisma.TransactionClient,
    args: {
      companyId: string;
      productId: string;
      quantity: Prisma.Decimal | number;
      serials: readonly string[] | null | undefined;
      from: SerialNumberStatus[];
      fromShopId?: string;
      /** Refuse a serial sold to someone else (a customer return). */
      customerId?: string | null;
      to: { status: SerialNumberStatus; shopId?: string; storageLocationId?: string | null; clearSale?: boolean };
      event: string;
      document: { type: string; id: string; number: string };
      userId: string | null;
      label?: string;
    },
  ): Promise<string[]> {
    const product = await tx.product.findUnique({ where: { id: args.productId }, select: { isSerialised: true, productCode: true } });
    if (!product?.isSerialised) return [];
    const what = `${args.label ? `${args.label} ` : ''}(${product.productCode})`.trim();
    const qty = new Prisma.Decimal(args.quantity);
    if (!qty.isInteger()) throw new BadRequestException(`${what}: a serialised product moves in whole units`);
    const serials = cleanSerials(args.serials);
    if (serials.length !== qty.toNumber()) {
      throw new BadRequestException(`${what}: enter ${qty.toNumber()} serial number${qty.eq(1) ? '' : 's'}, one per unit (${serials.length} entered)`);
    }
    const keys = new Set<string>();
    for (const serial of serials) {
      if (keys.has(serial.toUpperCase())) throw new BadRequestException(`${what}: serial ${serial} is entered twice`);
      keys.add(serial.toUpperCase());
    }
    const rows = await tx.serialNumber.findMany({
      where: { companyId: args.companyId, productId: args.productId, serial: { in: serials, mode: 'insensitive' } },
      select: { id: true, serial: true, status: true, shopId: true, customerId: true },
    });
    const found = new Map(rows.map((r) => [r.serial.toUpperCase(), r]));
    const label: Record<SerialNumberStatus, string> = { IN_STOCK: 'in stock', SOLD: 'sold', RETURNED: 'returned to the supplier', SCRAPPED: 'scrapped', ISSUED: 'issued' };
    for (const serial of serials) {
      const row = found.get(serial.toUpperCase());
      if (!row) throw new BadRequestException(`${what}: serial ${serial} was never received`);
      if (!args.from.includes(row.status)) throw new BadRequestException(`${what}: serial ${row.serial} is ${label[row.status]}`);
      if (args.fromShopId && row.status === SerialNumberStatus.IN_STOCK && row.shopId !== args.fromShopId) {
        throw new BadRequestException(`${what}: serial ${row.serial} is in stock at another shop`);
      }
      if (args.customerId && row.customerId && row.customerId !== args.customerId) {
        throw new BadRequestException(`${what}: serial ${row.serial} was sold to another customer`);
      }
    }
    for (const serial of serials) {
      const row = found.get(serial.toUpperCase())!;
      const moved = await tx.serialNumber.updateMany({
        where: { id: row.id, status: row.status },
        data: {
          status: args.to.status,
          ...(args.to.shopId ? { shopId: args.to.shopId } : {}),
          ...(args.to.storageLocationId !== undefined ? { storageLocationId: args.to.storageLocationId } : {}),
          ...(args.to.clearSale ? { customerId: null, soldOn: null } : {}),
        },
      });
      if (moved.count !== 1) throw new BadRequestException(`${what}: serial ${row.serial} changed meanwhile`);
      await tx.serialNumberEvent.create({
        data: {
          companyId: args.companyId,
          serialNumberId: row.id,
          event: args.event,
          status: args.to.status,
          shopId: args.to.shopId ?? row.shopId,
          documentType: args.document.type,
          documentId: args.document.id,
          documentNumber: args.document.number,
          createdById: args.userId,
        },
      });
    }
    // In the order given, as each serial is stored (not the database's row order, which can change).
    return serials.map((serial) => found.get(serial.toUpperCase())!.serial);
  }

  /**
   * B3.7d: units a stocktake found (module on): one serial per unit, each new to the product or written off or
   * issued before (found again). They go in stock at the shop with a FOUND_IN_COUNT event.
   */
  async found(
    tx: Prisma.TransactionClient,
    args: { companyId: string; shopId: string; productId: string; quantity: Prisma.Decimal | number; serials: readonly string[] | null | undefined; document: { type: string; id: string; number: string }; userId: string | null; label?: string },
  ): Promise<string[]> {
    const product = await tx.product.findUnique({ where: { id: args.productId }, select: { isSerialised: true, productCode: true } });
    if (!product?.isSerialised) return [];
    const what = `${args.label ? `${args.label} ` : ''}(${product.productCode})`.trim();
    const qty = new Prisma.Decimal(args.quantity);
    if (!qty.isInteger()) throw new BadRequestException(`${what}: a serialised product is counted in whole units`);
    const serials = cleanSerials(args.serials);
    if (serials.length !== qty.toNumber()) {
      throw new BadRequestException(`${what}: name the ${qty.toNumber()} serial number${qty.eq(1) ? '' : 's'} found (${serials.length} entered)`);
    }
    const keys = new Set<string>();
    for (const serial of serials) {
      if (serial.length > MAX_SERIAL_LENGTH) throw new BadRequestException(`${what}: serial ${serial.slice(0, 20)}… is too long`);
      if (keys.has(serial.toUpperCase())) throw new BadRequestException(`${what}: serial ${serial} is entered twice`);
      keys.add(serial.toUpperCase());
    }
    const existing = await tx.serialNumber.findMany({
      where: { companyId: args.companyId, productId: args.productId, serial: { in: serials, mode: 'insensitive' } },
      select: { id: true, serial: true, status: true },
    });
    const known = new Map(existing.map((r) => [r.serial.toUpperCase(), r]));
    const out: string[] = [];
    for (const serial of serials) {
      const row = known.get(serial.toUpperCase());
      if (row && (row.status === SerialNumberStatus.IN_STOCK || row.status === SerialNumberStatus.SOLD)) {
        throw new BadRequestException(`${what}: serial ${row.serial} is ${row.status === SerialNumberStatus.IN_STOCK ? 'already in stock' : 'sold'}`);
      }
      const saved = row
        ? await tx.serialNumber.update({ where: { id: row.id }, data: { status: SerialNumberStatus.IN_STOCK, shopId: args.shopId, storageLocationId: null, customerId: null, soldOn: null } })
        : await tx.serialNumber.create({ data: { companyId: args.companyId, productId: args.productId, shopId: args.shopId, serial, status: SerialNumberStatus.IN_STOCK } });
      await tx.serialNumberEvent.create({
        data: { companyId: args.companyId, serialNumberId: saved.id, event: 'FOUND_IN_COUNT', status: SerialNumberStatus.IN_STOCK, shopId: args.shopId, documentType: args.document.type, documentId: args.document.id, documentNumber: args.document.number, createdById: args.userId },
      });
      out.push(saved.serial);
    }
    return out;
  }

  /**
   * B3.7d: what a stocktake line means for a serialised product's serials, checked without writing anything (submit
   * runs it as a check, post runs it again and applies it). Once the named serials move
   * the shop may not hold more serials in stock than units it will hold after the post: its stock now plus the
   * counted difference (the count itself when nothing moved since the count's snapshot). When that is fewer than the
   * serials held, at least the difference must be named missing (each in stock at the shop); otherwise up to the
   * difference may be named as found (new to the product, or written off or issued before), and units left unnamed
   * simply have no serial yet (as stock from before the product was serialised has none). The line's serials are a
   * list of missing ones in the first case, of found ones in the second.
   * Returns null for products that aren't serialised.
   */
  async planCount(
    tx: Prisma.TransactionClient,
    args: { companyId: string; shopId: string; productId: string; countedQty: Prisma.Decimal | number; expectedQty?: Prisma.Decimal | number | null; onHand?: Prisma.Decimal | number; serials: readonly string[] | null | undefined; label?: string; product?: { isSerialised: boolean; productCode: string }; tracked?: number },
  ): Promise<{ missing: string[]; found: string[]; tracked: number } | null> {
    const product = args.product ?? (await tx.product.findUnique({ where: { id: args.productId }, select: { isSerialised: true, productCode: true } }));
    if (!product?.isSerialised) return null;
    const what = `${args.label ? `${args.label} ` : ''}(${product.productCode})`.trim();
    // A fractional count (legacy stock counted before the product was serialised) is fine: only whole units hold serials.
    const counted = new Prisma.Decimal(args.countedQty);
    const tracked = args.tracked ?? (await tx.serialNumber.count({ where: { companyId: args.companyId, shopId: args.shopId, productId: args.productId, status: SerialNumberStatus.IN_STOCK } }));
    const serials = cleanSerials(args.serials);
    const keys = new Set<string>();
    for (const serial of serials) {
      if (serial.length > MAX_SERIAL_LENGTH) throw new BadRequestException(`${what}: serial ${serial.slice(0, 20)}… is too long`);
      if (keys.has(serial.toUpperCase())) throw new BadRequestException(`${what}: serial ${serial} is entered twice`);
      keys.add(serial.toUpperCase());
    }
    const rows = serials.length
      ? await tx.serialNumber.findMany({ where: { companyId: args.companyId, productId: args.productId, serial: { in: serials, mode: 'insensitive' } }, select: { serial: true, status: true, shopId: true } })
      : [];
    const known = new Map(rows.map((r) => [r.serial.toUpperCase(), r]));
    // The stock the shop holds after the post, in whole units (a legacy fraction holds no serial).
    const expected = new Prisma.Decimal(args.expectedQty ?? counted);
    const after = new Prisma.Decimal(args.onHand ?? expected).add(counted.sub(expected));
    const units = Math.max(0, after.floor().toNumber());
    if (units < tracked) {
      const least = tracked - units;
      if (serials.length < least) {
        throw new BadRequestException(`${what}: ${tracked} held by serial but ${units} will be in stock: name at least ${least} missing serial number${least === 1 ? '' : 's'} (${serials.length} entered)`);
      }
      for (const serial of serials) {
        const row = known.get(serial.toUpperCase());
        if (!row) throw new BadRequestException(`${what}: serial ${serial} was never received`);
        if (row.status !== SerialNumberStatus.IN_STOCK || row.shopId !== args.shopId) throw new BadRequestException(`${what}: serial ${row.serial} is not in stock at this shop`);
      }
      return { missing: serials, found: [], tracked };
    }
    const most = units - tracked;
    if (serials.length > most) {
      throw new BadRequestException(`${what}: ${units} will be in stock and ${tracked} already held by serial: at most ${most} serial number${most === 1 ? '' : 's'} can be found (${serials.length} entered)`);
    }
    for (const serial of serials) {
      const row = known.get(serial.toUpperCase());
      if (row && (row.status === SerialNumberStatus.IN_STOCK || row.status === SerialNumberStatus.SOLD)) {
        throw new BadRequestException(`${what}: serial ${row.serial} is ${row.status === SerialNumberStatus.IN_STOCK ? 'already in stock' : 'sold'}`);
      }
    }
    return { missing: [], found: serials, tracked };
  }

  /** Whether serialised products move by serial for this shop's company (module on); its company id, or null. */
  async companyFor(tx: Prisma.TransactionClient, shopId: string): Promise<string | null> {
    const shop = await tx.shop.findUnique({ where: { id: shopId }, select: { companyId: true } });
    return shop?.companyId && (await this.enabled(shop.companyId, shopId)) ? shop.companyId : null;
  }

  async list(user: RequestUser, query: ListSerialNumbersDto) {
    const companyId = requireCompanyId(user);
    if (query.shop_id) {
      await verifyShopInTenant(this.prisma, user, query.shop_id);
      assertShopScope(user, query.shop_id);
    }
    const scoped = shopIdsForUser(user);
    const q = query.q?.trim();
    const rows = await this.prisma.serialNumber.findMany({
      where: {
        companyId,
        ...(query.shop_id ? { shopId: query.shop_id } : scoped?.length ? { shopId: { in: scoped } } : {}),
        ...(query.status ? { status: query.status } : {}),
        ...(query.product_id ? { productId: query.product_id } : {}),
        ...(q ? { OR: [{ serial: { contains: q, mode: 'insensitive' } }, { product: { productCode: { contains: q, mode: 'insensitive' } } }, { customer: { customerName: { contains: q, mode: 'insensitive' } } }] } : {}),
      },
      include: DETAIL,
      orderBy: [{ updatedAt: 'desc' }, { id: 'asc' }],
      take: Math.min(query.take ?? 200, 500),
    });
    return rows.map((r) => this.serialize(r));
  }

  async get(user: RequestUser, id: string) {
    const companyId = requireCompanyId(user);
    const row = await this.prisma.serialNumber.findFirst({
      where: { id, companyId },
      include: { ...DETAIL, events: { orderBy: [{ createdAt: 'asc' }, { id: 'asc' }] } },
    });
    if (!row) throw new NotFoundException('Serial number not found');
    assertShopScope(user, row.shopId);
    return {
      ...this.serialize(row),
      events: row.events.map((e) => ({ id: e.id, event: e.event, status: e.status, documentType: e.documentType, documentId: e.documentId, documentNumber: e.documentNumber, notes: e.notes, createdAt: e.createdAt.toISOString() })),
    };
  }

  /** The warranty end and notes can be corrected by hand; the change is kept in the history. */
  async update(user: RequestUser, id: string, dto: UpdateSerialNumberDto) {
    const current = await this.get(user, id);
    const companyId = requireCompanyId(user);
    const warrantyEnd = dto.warrantyEnd === undefined ? undefined : dto.warrantyEnd ? new Date(`${dto.warrantyEnd}T00:00:00Z`) : null;
    await this.prisma.$transaction(async (tx) => {
      await tx.serialNumber.update({ where: { id }, data: { warrantyEnd, notes: dto.notes === undefined ? undefined : dto.notes.trim() || null } });
      if (warrantyEnd !== undefined && (warrantyEnd?.toISOString().slice(0, 10) ?? null) !== current.warrantyEnd) {
        await tx.serialNumberEvent.create({
          data: { companyId, serialNumberId: id, event: 'WARRANTY_SET', status: current.status, shopId: current.shop.id, notes: warrantyEnd ? `Warranty until ${warrantyEnd.toISOString().slice(0, 10)}` : 'Warranty end cleared', createdById: user.id },
        });
      }
    });
    return this.get(user, id);
  }

  private serialize(row: Prisma.SerialNumberGetPayload<{ include: typeof DETAIL }>) {
    return {
      id: row.id,
      serial: row.serial,
      status: row.status,
      product: { id: row.product.id, productCode: row.product.productCode, description: row.product.description },
      shop: row.shop,
      storageLocation: row.storageLocation,
      receipt: row.grItem ? { id: row.grItem.header.id, grNumber: row.grItem.header.grNumber, grDate: row.grItem.header.grDate.toISOString().slice(0, 10), supplierName: row.grItem.header.supplierName } : null,
      warrantyEnd: row.warrantyEnd?.toISOString().slice(0, 10) ?? null,
      customer: row.customer,
      soldOn: row.soldOn?.toISOString().slice(0, 10) ?? null,
      notes: row.notes,
      updatedAt: row.updatedAt.toISOString(),
    };
  }
}
