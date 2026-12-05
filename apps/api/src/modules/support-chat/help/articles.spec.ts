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
});

describe('searchHelp', () => {
  it('finds the guide a customer question is about', () => {
    expect(searchHelp('how do I create a purchase order?')[0]?.id).toBe('create-po');
    expect(searchHelp('receiving goods from a supplier')[0]?.id).toBe('goods-receipt');
    expect(searchHelp('download a CSV export')[0]?.id).toBe('exports');
  });

  it('returns nothing for a question no guide covers, and respects the limit', () => {
    expect(searchHelp('zzqx wibble')).toEqual([]);
    expect(searchHelp('the a of and')).toEqual([]);
    expect(searchHelp('stock products goods', 2).length).toBeLessThanOrEqual(2);
  });
});
