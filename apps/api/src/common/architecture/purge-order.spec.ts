import { readFileSync } from 'fs';
import { join } from 'path';

/** The test data purge deletes table by table, so a row that keeps another from being deleted has to go before it. */
const SCRIPT = readFileSync(join(__dirname, '..', '..', '..', 'prisma', 'purge-test-data.ts'), 'utf8');
const deletedAt = (model: string) => SCRIPT.indexOf(`prisma.${model}.deleteMany(`);

describe('the order of the test data purge', () => {
  it.each(['creditNote', 'customerReturn'])('deletes money handed back before %s', (model) => {
    expect(deletedAt('customerRefund')).toBeGreaterThan(-1);
    expect(deletedAt('customerRefund')).toBeLessThan(deletedAt(model));
  });
});
