import { BadRequestException } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import type { RequestUser } from '../../common/types/request-user';
import type { DocumentNumberService } from '../stock/document-number.service';

type Wanted = { user: Pick<RequestUser, 'shopId'>; companyId: string; count: number; isTaken: (employeeCode: string) => Promise<boolean> };

/**
 * The next free employee numbers. The counter belongs to a shop: that of the person who adds, or the oldest one, because
 * the Owner and HR can be without a shop of their own.
 */
export async function nextEmployeeCodes(tx: Prisma.TransactionClient, numbers: DocumentNumberService, { user, companyId, count, isTaken }: Wanted): Promise<string[]> {
  const shopId = user.shopId ?? (await tx.shop.findFirst({ where: { companyId, isActive: true }, orderBy: [{ createdAt: 'asc' }, { id: 'asc' }], select: { id: true } }))?.id;
  if (!shopId) throw new BadRequestException('Type an employee number yourself. People are numbered automatically once the company has a shop.');
  return numbers.nextConfiguredNumbers(tx, { shopId, docType: 'EMP', date: new Date(), count, isTaken });
}
