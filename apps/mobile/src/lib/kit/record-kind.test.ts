import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { websitePage } from '@/lib/assistant';
import { savedRoute } from '@/lib/save-once';
import { RECORD_KINDS, type RecordKind } from './record-kind';
import { filesIn, pages, read } from './source-files';

const API = path.resolve(__dirname, '../../../../api/src');
const ofServer = (file: string) => readFileSync(path.join(API, file), 'utf8');
const ID = '3f2b8c1e-0a4d-4b7e-9c11-2d5e6f7a8b9c';
const KINDS = Object.keys(RECORD_KINDS) as RecordKind[];

/** The kinds that Ask AI opens, each with what stands in front of the id in its address. */
const asked = new Map(
  [...ofServer('modules/agent-platform/assistant/page-context.ts').matchAll(/^ {2}'?([a-z-]+)'?: \{ at: '([^']+)', name:/gm)].map(([, kind, at]) => [kind, at] as const),
);
/** The addresses that have comments. */
const commented = [...ofServer('common/record-comments/record-kinds.ts').matchAll(/^ {2}'?([a-z/-]+)'?: \{ type: '/gm)].map(([, at]) => `/${at}`);

describe('the kinds of records', () => {
  it('each have a page', () => {
    const folders = pages().map((file) => file.slice('app/(app)'.length));
    const without = KINDS.filter((kind) => {
      const page = savedRoute(kind, ID)?.replace(`/${ID}`, '');
      return !page || !folders.some((file) => file.replace('/(tabs)', '').startsWith(`${page}/[`));
    });
    expect(without).toEqual([]);
  });

  it('are asked about where the server can open them', () => {
    expect(asked.size).toBeGreaterThan(10);
    expect(KINDS.filter((kind) => RECORD_KINDS[kind].isAsked).sort()).toEqual([...asked.keys()].sort());
  });

  it('are named to it by an address that it knows', () => {
    for (const [kind, at] of asked) expect(websitePage(savedRoute(kind, ID) ?? undefined)).toMatch(new RegExp(`^/${at}/${ID}$`));
  });

  it('have comments where the server has them', () => {
    expect(commented.length).toBeGreaterThan(10);
    const here = KINDS.flatMap((kind) => RECORD_KINDS[kind].comments?.path ?? []);
    // The CRM has pages and comments of its own.
    expect(here.sort()).toEqual(commented.filter((at) => !at.startsWith('/crm/')).sort());
    const abilities = ofServer('modules/me-config/phone-abilities.ts');
    for (const kind of KINDS) {
      const comments: { needs?: string } | null = RECORD_KINDS[kind].comments;
      if (comments?.needs) expect(abilities).toContain(`'${comments.needs}',`);
    }
  });
});

describe('the pages of records', () => {
  /** An approval is a question about a record, and has comments of its own. A person and one piece with its serial number are no records of the business, and a quote request is asked and discussed on the website. */
  const WITHOUT = ['app/(app)/approvals/[id].tsx', 'app/(app)/people/[id].tsx', 'app/(app)/serial-numbers/[id].tsx', 'app/(app)/supplier-quotes/[id].tsx'];
  const drawn = [...pages(), ...filesIn('src/components')].filter((file) => /<RecordPage\b/.test(read(file)));

  it('say which record they show', () => {
    expect(drawn.length).toBeGreaterThan(18);
    expect(drawn.filter((file) => !/\brecord=\{\{ kind/.test(read(file)))).toEqual(WITHOUT);
  });
});
