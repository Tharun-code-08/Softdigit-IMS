import { readFileSync, readdirSync } from 'node:fs';
import { join, relative } from 'node:path';

/**
 * Who puts a deal into a stage. Approvals are asked in `DealsService.move` only, so nothing else may move a deal: an
 * automation step or an action on many deals that does has to go through it. Each of the others stands here with its reason.
 */
const MOVERS: Record<string, string> = {
  'deals/deal-move.ts': 'the move itself',
  'deals/deals.service.ts': 'by hand and by API: asks first',
  'deals/deal-approval.service.ts': 'after everybody said yes',
  'deals/deal-quotations.service.ts': 'an order that exists already is a fact',
  'setup/stage-merge.ts': 'the owner makes one stage of two that mean the same',
};
const CRM = join(__dirname, '..');
const files = (folder: string): string[] => readdirSync(folder, { withFileTypes: true }).flatMap((one) => (one.isDirectory() ? files(join(folder, one.name)) : one.name.endsWith('.ts') && !one.name.endsWith('.spec.ts') ? [join(folder, one.name)] : []));

it('no deal is moved past its approval', () => {
  const movers = files(CRM).filter((path) => /\bmoveIn\(|crmDeal\.update(Many)?\([^;]*\bstage(Key|Kind)\b|UPDATE crm_deals SET stage/.test(readFileSync(path, 'utf8')));
  expect(movers.map((path) => relative(CRM, path).replace(/\\/g, '/')).sort()).toEqual(Object.keys(MOVERS).sort());
});
