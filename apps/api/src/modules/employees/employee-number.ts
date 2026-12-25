import { BadRequestException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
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

export const isTaken = (error: unknown) => error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002';

/** Somebody else can take the same number at this moment. The next attempt sees theirs and takes the one after it. */
export async function againWhenTaken<T>(mostAttempts: number, work: () => Promise<T>): Promise<T> {
  for (let attempt = 1; ; attempt += 1) {
    try {
      return await work();
    } catch (error) {
      if (attempt >= mostAttempts || !isTaken(error)) throw error;
    }
  }
}
