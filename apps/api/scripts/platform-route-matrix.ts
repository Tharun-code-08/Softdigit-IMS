/**
 * Platform route matrix: every route a platform admin can call (PlatformAdminGuard on the controller or the handler),
 * with its throttle, whether its controller or services write the platform audit trail or use system access, and
 * which front end calls it.
 *
 *   npx ts-node --transpile-only scripts/platform-route-matrix.ts > ../../docs/platform-admin/route-matrix.md
 *
 * It reads the source with regular expressions, so it is a review aid, not a proof:
 * - "Audit" and "System access" are per controller (the controller file and the `./*.service` files it imports).
 * - "Used by" searches the admin and web sources for the route's last fixed path segment(s). Treat a miss as "check".
 */
import { readdirSync, readFileSync, statSync } from 'fs';
import { dirname, join, relative, resolve } from 'path';

const API_SRC = resolve(__dirname, '../src');
const REPO = resolve(__dirname, '../../..');
const FRONTENDS = { admin: join(REPO, 'apps/admin/src'), web: join(REPO, 'apps/web/src') };

function walk(dir: string, match: (f: string) => boolean, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    const full = join(dir, name);
    if (statSync(full).isDirectory()) {
      if (name !== 'node_modules') walk(full, match, out);
    } else if (match(full)) out.push(full);
  }
  return out;
}

const frontendFiles = Object.fromEntries(
  Object.entries(FRONTENDS).map(([key, dir]) => [
    key,
    walk(dir, (f) => /\.(ts|tsx)$/.test(f) && !/\.test\.tsx?$/.test(f)).map((f) => readFileSync(f, 'utf8')),
  ]),
) as Record<keyof typeof FRONTENDS, string[]>;
const frontendText = Object.fromEntries(Object.entries(frontendFiles).map(([key, files]) => [key, files.join('\n')])) as Record<keyof typeof FRONTENDS, string>;

type Route = { method: string; path: string; controller: string; file: string; throttled: boolean; audit: string; systemAccess: boolean; usedBy: string };

const strArg = (args: string | undefined) => {
  if (!args) return '';
  const m = args.match(/['"`]([^'"`]*)['"`]/);
  return m ? m[1] : '';
};
const join2 = (...parts: string[]) => parts.map((p) => p.replace(/^\/+|\/+$/g, '')).filter(Boolean).join('/');

/** The controller file plus the local services it imports. */
function relatedSource(file: string, text: string): string {
  const dir = dirname(file);
  const imports = [...text.matchAll(/from '(\.{1,2}\/[^']+\.service)'/g)].map((m) => resolve(dir, `${m[1]}.ts`));
  return [text, ...imports.map((f) => { try { return readFileSync(f, 'utf8'); } catch { return ''; } })].join('\n');
}

const escape = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const PARAM = '(?:\\$\\{[^}]+\\}|[\\w.-]+)';

/**
 * Whether a front end builds this path: the full path, or any tail of it that starts after a parameter (front ends
 * build those from a helper, e.g. `${tenantPath(id)}/draft/modules`), with parameters as `${...}` or literal values.
 */
/** Paths a front end builds across files, which the search cannot follow. Checked by hand; keep this list short. */
const KNOWN_CONSUMERS: Record<string, string> = {
  // apps/admin/src/pages/UsagePage.tsx passes `/platform/tenant-usage/${id}` + path to components/UsageActivity.tsx.
  'platform/tenant-usage/:companyId/activity': 'admin (via UsageActivity)',
  'platform/tenant-usage/:companyId/history': 'admin (via UsageActivity)',
  'platform/tenant-usage/:companyId/operations': 'admin (via UsageActivity)',
};

function usedBy(path: string): string {
  if (KNOWN_CONSUMERS[path]) return KNOWN_CONSUMERS[path];
  const segments = path.split('/');
  const tails: string[] = [];
  segments.forEach((segment, i) => {
    if (i === 0 || segments[i - 1].startsWith(':')) tails.push(segments.slice(i).join('/'));
  });
  const patterns = tails
    .filter((tail) => tail.replace(/:[^/]+/g, '').replace(/\//g, '').length >= 4)
    .map((tail) => {
      const body = tail.split('/').map((s) => (s.startsWith(':') ? PARAM : escape(s))).join('/');
      // A tail after a parameter must follow `}` (a helper) to count; the full path may start anywhere after a slash.
      return new RegExp(tail === path ? `/${body}(?![\\w-])` : `\\}/${body}(?![\\w-])`);
    });
  // Or one file that has every fixed segment as a path piece (paths split across helpers, e.g. allowancePath + '/default').
  const fixed = segments.filter((seg) => !seg.startsWith(':') && seg !== 'platform' && seg !== 'tenants');
  const inOneFile = (files: string[]) =>
    fixed.length > 0 && files.some((text) => fixed.every((seg) => text.includes(`/${seg}`) || text.includes(`${seg}/`) || text.includes(`'${seg}'`)));
  const hits = (Object.keys(FRONTENDS) as Array<keyof typeof FRONTENDS>).filter(
    (key) => patterns.some((re) => re.test(frontendText[key])) || inOneFile(frontendFiles[key]),
  );
  return hits.length ? hits.join(', ') : 'none';
}

/** The decorator block written right above `export class` (stops at the previous class, imports or other code). */
function classHeader(text: string, classIndex: number): string {
  const lines = text.slice(0, classIndex).split('\n');
  const kept: string[] = [];
  for (let i = lines.length - 1; i >= 0; i--) {
    const line = lines[i];
    if (/^(\}|import |const |let |export |function |type |interface )/.test(line)) break;
    kept.unshift(line);
  }
  return kept.join('\n');
}

const routes: Route[] = [];
for (const file of walk(API_SRC, (f) => f.endsWith('.controller.ts'))) {
  const text = readFileSync(file, 'utf8');
  const classStarts = [...text.matchAll(/export class (\w+)/g)];
  classStarts.forEach((match, i) => {
    const header = classHeader(text, match.index!);
    if (!/@Controller\(/.test(header)) return;
    const name = match[1];
    const base = strArg(header.match(/@Controller\(([^)]*)\)/)?.[1]);
    const classGuarded = /@UseGuards\([^)]*PlatformAdminGuard/.test(header);
    const classThrottled = /@Throttle\(/.test(header);
    const body = text.slice(match.index!, classStarts[i + 1]?.index ?? text.length);
    const related = relatedSource(file, text);
    const audit = /logPlatformAction\(/.test(related) ? 'yes' : 'no';
    const systemAccess = /runWithSystemAccess\(/.test(related);
    // Each handler: its decorators, then the method name.
    const handlerRe = /((?:\s*@\w+\([^@]*?\)\s*)+)\s*(?:async\s+)?(\w+)\s*\(/g;
    for (const m of body.matchAll(handlerRe)) {
      const decorators = m[1];
      const verb = decorators.match(/@(Get|Post|Put|Patch|Delete)\(([^)]*)\)/);
      if (!verb) continue;
      const guarded = classGuarded || /@UseGuards\([^)]*PlatformAdminGuard/.test(decorators);
      if (!guarded) continue;
      const path = join2(base, strArg(verb[2]));
      routes.push({
        method: verb[1].toUpperCase(),
        path,
        controller: name,
        file: relative(REPO, file),
        throttled: classThrottled || /@Throttle\(/.test(decorators),
        audit,
        systemAccess,
        usedBy: usedBy(path),
      });
    }
  });
}

routes.sort((a, b) => a.path.localeCompare(b.path) || a.method.localeCompare(b.method));
const lines = [
  '# Platform-admin route matrix',
  '',
  `Generated by \`apps/api/scripts/platform-route-matrix.ts\` on ${new Date().toISOString().slice(0, 10)}. Re-run it after changing platform routes.`,
  '',
  'Every route below is behind `PlatformAdminGuard`: an allowlisted email (`PLATFORM_ADMIN_EMAILS`), an active account with two-step verification (`PLATFORM_ADMIN_MFA_REQUIRED`, on by default), and no tenant support session. All are under `/api/v1`.',
  '',
  'Columns read the source with regular expressions (see the script): **Audit** and **System access** are per controller; **Used by** searches the front ends for the path and can miss dynamic paths.',
  '',
  `Total: ${routes.length} routes; used by the admin app: ${routes.filter((r) => r.usedBy.includes('admin')).length}; by the web app only: ${routes.filter((r) => r.usedBy === 'web').length}; by neither: ${routes.filter((r) => r.usedBy === 'none').length}.`,
  '',
  '| Method | Path | Controller | Throttled | Audit | System access | Used by |',
  '|---|---|---|---|---|---|---|',
  ...routes.map((r) => `| ${r.method} | \`${r.path}\` | ${r.controller} | ${r.throttled ? 'yes' : 'global only'} | ${r.audit} | ${r.systemAccess ? 'yes' : 'no'} | ${r.usedBy} |`),
  '',
];
process.stdout.write(lines.join('\n'));
