/**
 * Writes the 2027 plan catalogue the landing page ships with its code.
 *
 *   npx ts-node --transpile-only scripts/generate-plan-catalogue.ts
 *
 * The file is checked in; plan-catalogue.spec.ts fails when it differs from what the API builds, so the page and the
 * server cannot drift apart.
 */
import { writeFileSync } from 'fs';
import { resolve } from 'path';
import { staticCatalogue2027 } from '../src/common/plans/plan-catalogue';

const target = resolve(__dirname, '../../web/src/lib/plan-catalogue.generated.json');
writeFileSync(target, `${JSON.stringify(staticCatalogue2027(), null, 2)}\n`, 'utf8');
console.log(`Wrote ${target}`);
