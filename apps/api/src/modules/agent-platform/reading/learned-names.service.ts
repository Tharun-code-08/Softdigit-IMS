import { Injectable, Logger } from '@nestjs/common';
import { aliasKey, nameWords } from '@/common/matching/name-matching';
import { PrismaService } from '@/prisma/prisma.service';
import { activeLines, type DraftLine, type ReadingDraft } from './reading-draft';

/**
 * A name the shop uses for a product ("kala pen", "Curd"), kept once a person has said which product it is and approved the
 * draft, so the same name is known the next time, on paper and in chat.
 */
@Injectable()
export class LearnedNamesService {
  private readonly logger = new Logger(LearnedNamesService.name);

  constructor(private readonly prisma: PrismaService) {}

  /** Never fails the approval it follows: the document is already made. */
  async learn(companyId: string, draft: ReadingDraft): Promise<void> {
    for (const line of namesToLearn(draft)) {
      const said = (line.written || line.name).trim();
      const key = aliasKey(said);
      try {
        // The full name of another product stays that product's: a one-off change must not turn every later "milk" into curd.
        if (await this.prisma.product.findFirst({ where: { companyId, id: { not: line.productId! }, description: { equals: said, mode: 'insensitive' } }, select: { id: true } })) continue;
        await this.prisma.whatsAppIntakeProductAlias.upsert({
          where: { companyId_supplierKey_aliasKey: { companyId, supplierKey: '', aliasKey: key } },
          create: { companyId, supplierKey: '', aliasKey: key, productId: line.productId! },
          update: { productId: line.productId!, uses: { increment: 1 }, lastUsedAt: new Date() },
        });
      } catch (err) {
        this.logger.warn(`Could not remember a product name: ${err instanceof Error ? err.message : String(err)}`);
      }
    }
  }
}

/** Lines whose product a person picked, unless the name is one that several products have ("pen"): that stays a question. */
export function namesToLearn(draft: ReadingDraft): DraftLine[] {
  return activeLines(draft).filter((line) => {
    const words = nameWords(line.written || line.name);
    if (!line.picked || !line.productId || aliasKey(line.written || line.name).length < 3 || words.every((w) => /^\d/.test(w))) return false;
    const holding = line.suggestions.filter((s) => {
      const has = nameWords(s.label);
      return words.every((w) => has.includes(w));
    });
    return holding.length < 2;
  });
}
