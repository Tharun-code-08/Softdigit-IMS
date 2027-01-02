import { readdirSync, readFileSync, statSync } from 'fs';
import { join, relative } from 'path';

/**
 * Every BullMQ processor runs outside a request, so it must set its tenant
 * context explicitly (#239): `runJobAsCompany` or `TenantContext.run` for one
 * company, or `TenantContext.runWithSystemAccess` for work across tenants. Without it, the
 * query falls back to implicit system access, which strict mode removes.
 */

function sourceFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return sourceFiles(path);
    return name.endsWith('.ts') && !name.endsWith('.spec.ts') ? [path] : [];
  });
}

const SETS_CONTEXT = /TenantContext\.(runWithSystemAccess|run)\(|runJobAsCompany\(/;

/** What stands in a method of a class, or null when the class has none of that name. */
function bodyOf(text: string, method: string): string | null {
  const head = new RegExp(`^  (?:private |protected |public )?(?:async )?${method}\\(`, 'm').exec(text);
  if (!head) return null;
  const end = text.indexOf('\n  }\n', head.index);
  return text.slice(head.index, end < 0 ? undefined : end);
}

/** A method sets a context itself, or hands its work only to methods of the class that do. */
function setsContext(text: string, method: string, seen: readonly string[] = []): boolean {
  const body = bodyOf(text, method);
  if (body === null || seen.includes(method)) return false;
  if (SETS_CONTEXT.test(body)) return true;
  const handedTo = [...new Set([...body.matchAll(/\bthis\.(\w+)\(/g)].map(([, name]) => name!))].filter((name) => bodyOf(text, name) !== null);
  return handedTo.length > 0 && handedTo.every((name) => setsContext(text, name, [...seen, method]));
}

describe('background entry points set a TenantContext', () => {
  const src = join(__dirname, '..', '..');
  const processors = sourceFiles(src)
    .map((file) => ({ file: relative(src, file), text: readFileSync(file, 'utf8') }))
    .filter(({ text }) => /extends WorkerHost/.test(text));

  it('finds the processors', () => {
    expect(processors.length).toBeGreaterThanOrEqual(14);
  });

  it('every processor wraps process() in an explicit TenantContext', () => {
    const missing = processors.filter(({ text }) => !setsContext(text, 'process')).map(({ file }) => file);
    expect(missing).toEqual([]);
  });

  it('follows process() into the methods it hands the work to, each of them', () => {
    const worker = (rest: string) => `class Worker extends WorkerHost {\n  process(job: Job) {\n    return job.name === 'a' ? this.one() : this.two();\n  }\n${rest}\n}\n`;
    const good = '\n  async one() {\n    await runJobAsCompany(QUEUE, () => id, work, this.logger);\n  }\n';
    const bad = '\n  private async two() {\n    await this.prisma.shop.findMany();\n  }\n';
    expect(setsContext(worker(good + good.replace('one', 'two')), 'process')).toBe(true);
    expect(setsContext(worker(good + bad), 'process')).toBe(false);
  });
});
