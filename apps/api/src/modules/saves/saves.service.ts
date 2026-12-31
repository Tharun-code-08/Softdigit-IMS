import { BadRequestException, Injectable } from '@nestjs/common';
import { IDEMPOTENCY_KEY } from '../../common/context/idempotency-header';
import type { RequestUser } from '../../common/types/request-user';
import { savedKeys } from '../../common/utils/saves';
import { PrismaService } from '../../prisma/prisma.service';

export type SaveAnswer = { saved: true; kind: string; id: string } | { saved: false };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

@Injectable()
export class SavesService {
  constructor(private readonly prisma: PrismaService) {}

  /**
   * Whether the person's own save with this key happened in the company they work in, and what it made. Only exact keys
   * of this company are looked up, and only rows this person wrote. A key of somebody else is answered like one nobody
   * used.
   */
  async find(user: RequestUser, key: string): Promise<SaveAnswer> {
    if (!IDEMPOTENCY_KEY.test(key)) throw new BadRequestException('This is not an idempotency key');
    const known = new Map(savedKeys(user, key).map((entry) => [entry.stored, entry]));
    const rows = await this.prisma.idempotencyKey.findMany({
      where: { key: { in: [...known.keys()] }, userId: user.id, OR: [{ expiresAt: null }, { expiresAt: { gt: new Date() } }] },
      orderBy: { createdAt: 'desc' },
      select: { key: true, result: true },
    });
    for (const row of rows) {
      const entry = known.get(row.key);
      const id = entry && (row.result as Record<string, unknown> | null)?.[entry.field];
      if (entry && typeof id === 'string') return { saved: true, kind: entry.kind, id };
    }
    // A record's comment keeps its key on the comment itself.
    if (user.companyId && UUID.test(key)) {
      const comment = await this.prisma.recordComment.findFirst({ where: { companyId: user.companyId, key, authorId: user.id }, select: { id: true } });
      if (comment) return { saved: true, kind: 'record-comment', id: comment.id };
    }
    return { saved: false };
  }
}
