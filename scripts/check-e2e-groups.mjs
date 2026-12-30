// Checks that the groups of the API e2e suite together ran every spec file exactly once.
//
// Usage: node scripts/check-e2e-groups.mjs <results dir> <number of groups>
// The results dir holds one jest --json report per group (any depth, *.json).
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const SPEC = /\.e2e-spec\.ts$/;
const listFiles = (dir) =>
  readdirSync(dir, { recursive: true }).map((file) => String(file).replaceAll('\\', '/'));

/** What is wrong with the reports, as readable lines; empty when every spec ran once. */
export function findProblems(specs, reports, groups) {
  const problems = [];
  if (reports.length !== groups) problems.push(`expected ${groups} group reports, found ${reports.length}`);
  const runs = new Map();
  for (const report of reports) {
    for (const { name } of report.testResults) {
      const spec = name.replaceAll('\\', '/').replace(/^.*\/apps\/api\/test\//, '');
      runs.set(spec, (runs.get(spec) ?? 0) + 1);
    }
  }
  for (const spec of specs) {
    const count = runs.get(spec) ?? 0;
    if (count !== 1) problems.push(`${spec} ran ${count} times`);
  }
  for (const spec of runs.keys()) {
    if (!specs.includes(spec)) problems.push(`${spec} ran but is not in apps/api/test`);
  }
  return problems;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const [dir, groups] = process.argv.slice(2);
  if (!dir || !Number.isInteger(Number(groups))) {
    console.error('Usage: node scripts/check-e2e-groups.mjs <results dir> <number of groups>');
    process.exit(2);
  }
  const testDir = fileURLToPath(new URL('../apps/api/test', import.meta.url));
  const specs = listFiles(testDir).filter((file) => SPEC.test(file));
  const reports = listFiles(dir)
    .filter((file) => file.endsWith('.json'))
    .map((file) => JSON.parse(readFileSync(join(dir, file), 'utf8')));
  const problems = findProblems(specs, reports, Number(groups));
  if (problems.length > 0) {
    for (const problem of problems) console.error(`::error::${problem}`);
    process.exit(1);
  }
  const tests = reports.reduce((sum, report) => sum + report.numTotalTests, 0);
  console.log(`All ${specs.length} spec files ran once, in ${reports.length} groups (${tests} tests).`);
}
