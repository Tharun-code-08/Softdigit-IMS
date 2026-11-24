import { Injectable } from '@nestjs/common';
import { AuditAction, StockReservationStatus } from '@prisma/client';
import { runSerializableTxWithRetry } from '../../common/utils/serializable-tx';
import { PrismaService } from '../../prisma/prisma.service';
import { AuditService } from '../audit/audit.service';
import { StockReservationsService } from '../stock/stock-reservations.service';

/** The company setting: open reservations older than this many days are released (unset or 0: never). */
export const RESERVATION_EXPIRY_SETTING = 'RESERVATION_EXPIRY_DAYS';

export function expiryDays(value: string | null | undefined): number | null {
  const days = Number(value);
  return Number.isInteger(days) && days > 0 ? days : null;
}

/**
 * B3.5d: reservations that have waited too long (B3.5a). A company that sets RESERVATION_EXPIRY_DAYS has every
 * order's open reservations released once they are that old (reason EXPIRED); the orders stay confirmed and can
 * still be delivered from free stock. Off by default.
 */
@Injectable()
export class ReservationExpiryService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly reservations: StockReservationsService,
    private readonly audit: AuditService,
  ) {}

  /** Companies with an expiry set, and their days (read with system access by the nightly run). */
  async companiesWithExpiry(): Promise<{ companyId: string; days: number }[]> {
    const rows = await this.prisma.companySetting.findMany({ where: { key: RESERVATION_EXPIRY_SETTING }, select: { companyId: true, value: true } });
    return rows.flatMap((r) => {
      const days = expiryDays(r.value);
      return days ? [{ companyId: r.companyId, days }] : [];
    });
  }

  /** Runs as the company (its RLS): releases the open reservations of orders reserved before `now - days`. */
  async expire(companyId: string, days: number, now = new Date()): Promise<{ orders: number }> {
    const before = new Date(now.getTime() - days * 24 * 60 * 60 * 1000);
    const stale = await this.prisma.stockReservation.findMany({
      where: { companyId, status: StockReservationStatus.OPEN, createdAt: { lt: before } },
      select: { salesOrderId: true },
      distinct: ['salesOrderId'],
    });
    for (const { salesOrderId } of stale) {
      const released = await runSerializableTxWithRetry(this.prisma, (tx) => this.reservations.releaseOrder(tx, salesOrderId, 'EXPIRED'));
      await this.audit.log({ companyId, userId: null, action: AuditAction.UPDATE, entityType: 'SALES_ORDER', entityId: salesOrderId, newValues: { reservationsReleased: released, reason: 'EXPIRED', afterDays: days } });
    }
    return { orders: stale.length };
  }
}
