import { Injectable, Logger } from '@nestjs/common';
import { SupportHelpStatus } from '@prisma/client';
import { TenantContext } from '@/common/tenant/tenant-context';
import { PrismaService } from '@/prisma/prisma.service';
import { EmbeddingService, similarity, toBytes } from '@/modules/agent-platform/free-answers/embedding.service';
import { HELP_ARTICLES } from './articles';
import { searchHelp, type HelpHit, type ScorableArticle } from './help-search';

const CACHE_MS = 60_000;
/** The text an article's meaning is made from: what it is about, plus the first steps' content. */
export const embedTextOf = (article: { title: string; summary: string | null; keywords: string[]; steps: string[] }): string =>
  [article.title, article.summary ?? '', article.keywords.join(', '), ...article.steps.slice(0, 4)].filter(Boolean).join('\n');

/**
 * The knowledge base as the bot sees it: published articles, from the database, cached for a minute so the Control
 * Center's searches and the bot's replies agree with what an admin just saved within minutes, not rounds of deploys.
 *
 * The search is hybrid: the keyword scorer is the floor (it works with nothing else configured), and when the
 * embeddings service is on it embeds the question and blends the articles' meanings in — so a customer's own words find
 * the article even when the words themselves do not. A store with no published rows (before the migration, or an empty
 * table) falls back to the compile-time list, so the bot keeps its shipped knowledge rather than nothing.
 */
@Injectable()
export class HelpStoreService {
  private readonly logger = new Logger(HelpStoreService.name);
  private cache: { articles: ScorableArticle[]; at: number } | null = null;
  private inFlight: Promise<ScorableArticle[]> | null = null;

  constructor(private readonly prisma: PrismaService, private readonly embeddings: EmbeddingService) {}

  async search(query: string, limit = 3): Promise<HelpHit[]> {
    const articles = await this.articles();
    // One embed for the question; when embeddings are off (no Bedrock region, or the flag) this resolves to null and
    // the scorer is the keyword one alone — the same result as before the column existed.
    const queryVector = (await this.embeddings.embed(query)) ?? null;
    return searchHelp(query, articles, limit, queryVector);
  }

  /** An admin save drops the cache, so the bot's next search reads the new words at once. */
  invalidate(): void {
    this.cache = null;
    this.inFlight = null;
  }

  /** The article's stored meaning, remade after a save; null (and the keyword-only search) when embeddings are off. */
  async reembed(articleId: string): Promise<void> {
    try {
      const article = await TenantContext.runWithSystemAccess(() =>
        this.prisma.supportHelpArticle.findUnique({ where: { id: articleId }, select: { title: true, summary: true, keywords: true, steps: true, embedding: true } }),
      );
      if (!article) return;
      const vector = await this.embeddings.embed(embedTextOf(article));
      const bytes = vector ? toBytes(vector) : null;
      // Only write when the embedding changed: saves happen far more often than meanings do.
      if (vector && similarity(article.embedding, vector) >= 0.999) return;
      await TenantContext.runWithSystemAccess(() => this.prisma.supportHelpArticle.update({ where: { id: articleId }, data: { embedding: bytes } }));
    } catch (err) {
      // A missing embedding is not an editor's failure: the keyword search is unchanged without one.
      this.logger.warn(`Help article not embedded: ${err instanceof Error ? err.message : String(err)}`);
    }
  }

  /** The searchable articles, cached; written by the admin panel, read mostly by the bot. */
  async articles(): Promise<ScorableArticle[]> {
    if (this.cache && Date.now() - this.cache.at < CACHE_MS) return this.cache.articles;
    this.inFlight ??= TenantContext.runWithSystemAccess(() =>
      this.prisma.supportHelpArticle.findMany({
        where: { status: SupportHelpStatus.PUBLISHED },
        orderBy: [{ sortOrder: 'asc' }, { title: 'asc' }],
        select: { slug: true, title: true, steps: true, keywords: true, embedding: true },
      }),
    )
      .then((rows) => {
        const articles = rows.map((row) => ({ id: row.slug, title: row.title, steps: row.steps, keywords: row.keywords, embedding: row.embedding }));
        // Published rows exist: the database is the knowledge, and the shipped list is retired.
        if (articles.length > 0) this.cache = { articles, at: Date.now() };
        return articles;
      })
      .catch((err: unknown) => {
        this.logger.error(`Help articles not loaded: ${err instanceof Error ? err.message : String(err)}`);
        return [] as ScorableArticle[];
      })
      .finally(() => (this.inFlight = null));
    const loaded = await this.inFlight;
    // No published rows (or an error): the shipped guides keep the bot answering until an admin publishes one.
    const articles = loaded.length > 0 ? loaded : HELP_ARTICLES.map((article) => ({ ...article, keywords: [], embedding: null }));
    this.cache ??= { articles, at: Date.now() };
    return articles;
  }
}
