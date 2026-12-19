import { matchShortcut } from '../free-answers/data-shortcuts.service';
import { parseTextShortcut } from '../free-answers/text-shortcuts';
import { MENUS } from './menu-definition';

/**
 * A report row carries on "as if the person had typed" its text. Every one must be answered from live data with no model call: a row
 * whose text the shortcuts do not know would go to the assistant, cost an AI call and could answer differently each time.
 */
describe('the Reports menu', () => {
  const reports = MENUS.reports.rows;

  it('every report row is a question answered from live data, with no model', () => {
    for (const row of reports) {
      expect(row.action.type).toBe('say');
      const text = (row.action as { text: string }).text;
      expect(matchShortcut(text) !== null || parseTextShortcut(text) !== null).toBe(true);
    }
  });

  it('offers the day, the week, the month, the top sellers, low stock and what is owed, within a list’s nine rows', () => {
    expect(reports.map((r) => r.key)).toEqual(['snapshot', 'revenue', 'yesterday', 'week', 'month', 'topmonth', 'low', 'overdue', 'unpaid']);
    expect(reports.length).toBeLessThanOrEqual(9);
  });

  it('each row needs the tool that reads its data, so a person only sees reports they may read', () => {
    for (const row of reports) expect(row.needs?.tool).toBeDefined();
    expect(Object.fromEntries(reports.map((r) => [r.key, r.needs!.tool]))).toMatchObject({ month: 'sales_overview', topmonth: 'top_selling', unpaid: 'list_invoices' });
  });

  it('the typed reports in other menus are answered the same way', () => {
    for (const menu of Object.values(MENUS)) {
      for (const row of menu.rows) {
        if (row.action.type !== 'say') continue;
        const text = row.action.text;
        const shortcut = matchShortcut(text) !== null || parseTextShortcut(text) !== null;
        // A row that is a request to draft something goes to the assistant on purpose ("I want to ..."); anything else must be a report.
        if (!/^I want to /.test(text) && text !== 'What should I reorder?') expect({ row: row.key, shortcut }).toEqual({ row: row.key, shortcut: true });
      }
    }
  });
});
