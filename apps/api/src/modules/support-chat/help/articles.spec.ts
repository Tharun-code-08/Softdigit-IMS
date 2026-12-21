import { readFileSync } from 'fs';
import { resolve } from 'path';
import * as ts from 'typescript';
import { HELP_ARTICLES } from './articles';
import { searchHelp } from './help-search';

/** The web Help page's guides, read from apps/web so the two copies cannot drift apart unnoticed. */
function webGuides(): Array<{ id: string; title: string; steps: string[] }> {
  const file = resolve(__dirname, '../../../../../web/src/lib/help-content.ts');
  const js = ts.transpileModule(readFileSync(file, 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 } }).outputText;
  const mod: { exports: Record<string, unknown> } = { exports: {} };
  new Function('module', 'exports', js)(mod, mod.exports);
  return mod.exports.HELP_GUIDES as Array<{ id: string; title: string; steps: string[] }>;
}

describe('support help articles', () => {
  it('match the web Help page guides exactly (ids, titles and steps)', () => {
    expect(HELP_ARTICLES).toEqual(webGuides());
  });

  it('have unique ids', () => {
    expect(new Set(HELP_ARTICLES.map((a) => a.id)).size).toBe(HELP_ARTICLES.length);
  });

  it('are seeded by the knowledge-base migration: every id appears there by slug', () => {
    const migration = readFileSync(resolve(__dirname, '../../../../prisma/migrations/20261221091000_support_help_kb/migration.sql'), 'utf8');
    for (const article of HELP_ARTICLES) expect(migration).toContain(`'${article.id}'`);
  });
});

describe('searchHelp', () => {
  const articles = HELP_ARTICLES.map((article) => ({ ...article, keywords: article.id === 'goods-receipt' ? ['GR', 'inward', 'delivery'] : [] }));
  const find = (question: string, limit = 3) => searchHelp(question, articles, limit);

  it('finds the guide a customer question is about', () => {
    expect(find('how do I create a purchase order?')[0]?.id).toBe('create-po');
    expect(find('receiving goods from a supplier')[0]?.id).toBe('goods-receipt');
    expect(find('download a CSV export')[0]?.id).toBe('exports');
  });

  it('matches a keyword when the title does not carry the word the customer used', () => {
    expect(find('my GR never arrived')[0]?.id).toBe('goods-receipt');
  });

  it('returns nothing for a question no guide covers, and respects the limit', () => {
    expect(find('zzqx wibble')).toEqual([]);
    expect(find('the a of and')).toEqual([]);
    expect(find('stock products goods', 2).length).toBeLessThanOrEqual(2);
  });
});
