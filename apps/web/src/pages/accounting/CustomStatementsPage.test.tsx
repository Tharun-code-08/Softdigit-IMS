import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render as rtlRender, screen, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { blankRow, type StatementRun, type StatementTemplate, type StatementTemplateSummary, statementValue } from '@/hooks/accounting/use-statement-templates';
import { CustomStatementsPage } from './CustomStatementsPage';

const render = () =>
  rtlRender(
    <MemoryRouter>
      <CustomStatementsPage />
    </MemoryRouter>,
  );

const mutates = { save: vi.fn(), remove: vi.fn(), sample: vi.fn() };
const calls = { run: vi.fn() };
const perms = { report: true };
let templates: StatementTemplateSummary[] = [];
let detail: StatementTemplate | undefined;
let run: StatementRun;

const accounts = [
  { id: 'g-di', code: '4100', name: 'Direct Income', parentId: 'g', rootType: 'INCOME', accountType: null, isGroup: true, isFrozen: false, isActive: true, templateKey: null },
  { id: 'a-sales', code: '4101', name: 'Sales', parentId: 'g-di', rootType: 'INCOME', accountType: 'INCOME_ACCOUNT', isGroup: false, isFrozen: false, isActive: true, templateKey: 'sales' },
  { id: 'a-cogs', code: '5111', name: 'Cost of Goods Sold', parentId: 'g', rootType: 'EXPENSE', accountType: 'COST_OF_GOODS_SOLD', isGroup: false, isFrozen: false, isActive: true, templateKey: 'cost_of_goods_sold' },
];

vi.mock('@/hooks/accounting/use-accounting-status', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/hooks/accounting/use-accounting-status')>()),
  useGlAccounts: () => ({ data: accounts }),
}));
vi.mock('@/hooks/accounting/use-statement-templates', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/hooks/accounting/use-statement-templates')>()),
  useStatementTemplates: () => ({ data: templates, isLoading: false, isError: false }),
  useStatementTemplate: (id: string | null) => ({ data: id ? detail : undefined, isLoading: false }),
  useStatementRun: (id: string | null, query: unknown) => {
    calls.run(id, query);
    return { data: run, isLoading: false, isError: false };
  },
  useSaveStatementTemplate: () => ({ mutate: mutates.save, isPending: false }),
  useDeleteStatementTemplate: () => ({ mutate: mutates.remove, isPending: false }),
  useAddSampleStatement: () => ({ mutate: mutates.sample, isPending: false }),
  downloadStatementCsv: vi.fn(),
}));
vi.mock('@/hooks/use-shops', () => ({ useShops: () => ({ data: [{ id: 'shop-1', shopNumber: '001', shopName: 'Main Shop' }] }) }));
vi.mock('@/hooks/use-breadcrumbs', () => ({ useBreadcrumbs: () => ({ items: [], subtitle: undefined }) }));
vi.mock('@/hooks/use-module-config', () => ({ useCustomModuleLabel: () => () => null }));
vi.mock('@/store/authStore', () => ({ useAuthStore: (pick: (s: unknown) => unknown) => pick({ user: { id: 'u-1' } }) }));
vi.mock('@/lib/permissions', () => ({ hasPermission: () => perms.report }));
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

describe('CustomStatementsPage', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    perms.report = true;
    templates = [
      { id: 't-1', name: 'Management profit and loss', description: 'Gross and net profit', basis: 'PERIOD', rows: 10, updatedAt: '2026-11-16T10:00:00.000Z' },
      { id: 't-2', name: 'Liquidity', description: null, basis: 'BALANCE', rows: 4, updatedAt: '2026-11-16T10:00:00.000Z' },
    ];
    detail = undefined;
    run = {
      template: { id: 't-1', name: 'Management profit and loss', description: 'Gross and net profit', basis: 'PERIOD' },
      from: '2026-04-01',
      to: '2026-11-16',
      periodicity: 'YEARLY',
      shopId: null,
      columns: [{ label: '1 Apr 2026 – 16 Nov 2026', from: '2026-04-01', to: '2026-11-16' }],
      rows: [
        { lineNo: 1, kind: 'HEADING', label: 'Trading', code: null, bold: false, indent: 0, isPercent: false, values: [null] },
        { lineNo: 2, kind: 'ACCOUNTS', label: 'Sales and direct income', code: 'REV', bold: false, indent: 1, isPercent: false, values: ['132000.00'] },
        { lineNo: 3, kind: 'FORMULA', label: 'Gross profit', code: 'GP', bold: true, indent: 0, isPercent: false, values: ['-4000.00'] },
        { lineNo: 4, kind: 'FORMULA', label: 'Gross margin', code: 'GPM', bold: false, indent: 1, isPercent: true, values: ['-3.03'] },
        { lineNo: 5, kind: 'FORMULA', label: 'Stock cover', code: 'SC', bold: false, indent: 0, isPercent: false, values: [null] },
      ],
    };
  });

  it('runs the first statement: headings blank, figures in Indian grouping, percentages, losses in red, no value as a dash', () => {
    render();
    expect(screen.getByRole('tab', { name: 'Management profit and loss' })).toHaveAttribute('aria-selected', 'true');
    expect(calls.run).toHaveBeenLastCalledWith('t-1', { from: undefined, to: undefined, periodicity: 'YEARLY', shopId: undefined });
    const table = screen.getByTestId('statement-table');
    expect(screen.getByText(/Over a period \(like the profit and loss\) · Gross and net profit/)).toBeInTheDocument();
    const [heading, sales, gross, margin, cover] = within(table).getAllByRole('row').slice(1);
    expect(heading).toHaveTextContent(/^Trading$/);
    expect(sales).toHaveTextContent('Sales and direct income1,32,000.00');
    expect(gross).toHaveTextContent('Gross profit-4,000.00');
    expect(within(gross).getByText('-4,000.00')).toHaveClass('text-destructive');
    expect(margin).toHaveTextContent('Gross margin-3.03%');
    expect(cover).toHaveTextContent('Stock cover—');
  });

  it('switches statement, columns and shop', () => {
    render();
    fireEvent.click(screen.getByRole('tab', { name: 'Liquidity' }));
    expect(calls.run).toHaveBeenLastCalledWith('t-2', expect.anything());
    fireEvent.change(screen.getByLabelText('Columns'), { target: { value: 'MONTHLY' } });
    fireEvent.change(screen.getByLabelText('Shop'), { target: { value: 'shop-1' } });
    expect(calls.run).toHaveBeenLastCalledWith('t-2', { from: undefined, to: undefined, periodicity: 'MONTHLY', shopId: 'shop-1' });
  });

  it('adds the sample, and deletes a statement', () => {
    render();
    fireEvent.click(screen.getByRole('button', { name: 'Add the sample profit and loss' }));
    expect(mutates.sample).toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Delete' }));
    expect(mutates.remove).toHaveBeenCalledWith('t-1', expect.anything());
  });

  it('lays out a statement: accounts rows with accounts and types, a formula row, reordering', () => {
    render();
    fireEvent.click(screen.getByRole('button', { name: 'New statement' }));
    const editor = screen.getByTestId('statement-editor');
    expect(within(editor).getByTestId('statement-problem')).toHaveTextContent('Give the statement a name.');
    fireEvent.change(within(editor).getByLabelText('Statement name'), { target: { value: 'Trading summary' } });
    // It starts with a heading and an accounts row.
    fireEvent.change(within(editor).getByLabelText('Row 1 label'), { target: { value: 'Trading' } });
    fireEvent.change(within(editor).getByLabelText('Row 2 label'), { target: { value: 'Sales' } });
    fireEvent.change(within(editor).getByLabelText('Row 2 code'), { target: { value: 'rev' } });
    const accountsPicker = within(editor).getByLabelText('Row 2 accounts') as HTMLSelectElement;
    expect(Array.from(accountsPicker.options).map((o) => o.textContent)).toEqual(['4100 Direct Income (group)', '4101 Sales', '5111 Cost of Goods Sold']);
    Array.from(accountsPicker.options).forEach((o) => (o.selected = o.value === 'g-di'));
    fireEvent.change(accountsPicker);
    fireEvent.click(within(within(editor).getByTestId('row-2')).getByLabelText(/Credits positive/));
    fireEvent.click(within(editor).getByRole('button', { name: 'Add accounts row' }));
    fireEvent.change(within(editor).getByLabelText('Row 3 label'), { target: { value: 'Cost' } });
    fireEvent.change(within(editor).getByLabelText('Row 3 code'), { target: { value: 'COGS' } });
    const types = within(editor).getByLabelText('Row 3 account types') as HTMLSelectElement;
    Array.from(types.options).forEach((o) => (o.selected = o.value === 'COST_OF_GOODS_SOLD'));
    fireEvent.change(types);
    fireEvent.click(within(editor).getByRole('button', { name: 'Add formula row' }));
    fireEvent.change(within(editor).getByLabelText('Row 4 label'), { target: { value: 'Gross profit' } });
    fireEvent.change(within(editor).getByLabelText('Row 4 formula'), { target: { value: 'REV - COGS' } });
    fireEvent.click(within(within(editor).getByTestId('row-4')).getByLabelText('Bold'));
    // Cost moved above sales, then back.
    fireEvent.click(within(editor).getByLabelText('Move row 3 up'));
    expect(within(editor).getByLabelText('Row 2 label')).toHaveValue('Cost');
    fireEvent.click(within(editor).getByLabelText('Move row 2 down'));
    fireEvent.click(within(editor).getByRole('button', { name: 'Save statement' }));
    const input = mutates.save.mock.calls[0][0].input;
    expect([input.name, input.basis]).toEqual(['Trading summary', 'PERIOD']);
    expect(input.rows.map((r: { kind: string; label: string; code: string | null }) => [r.kind, r.label, r.code])).toEqual([
      ['HEADING', 'Trading', null],
      ['ACCOUNTS', 'Sales', 'REV'],
      ['ACCOUNTS', 'Cost', 'COGS'],
      ['FORMULA', 'Gross profit', null],
    ]);
    expect(input.rows[1]).toMatchObject({ accountIds: ['g-di'], creditPositive: true, formula: null });
    expect(input.rows[2]).toMatchObject({ accountTypes: ['COST_OF_GOODS_SOLD'] });
    expect(input.rows[3]).toMatchObject({ formula: 'REV - COGS', bold: true });
  });

  it('edits a statement with its own rows', () => {
    detail = { id: 't-1', name: 'Management profit and loss', description: null, basis: 'PERIOD', rows: [{ ...blankRow('FORMULA'), lineNo: 1, label: 'Net profit', code: 'NP', formula: 'GP - OVER' }] };
    render();
    fireEvent.click(screen.getByRole('button', { name: 'Edit this statement' }));
    const editor = screen.getByTestId('statement-editor');
    expect(within(editor).getByLabelText('Row 1 formula')).toHaveValue('GP - OVER');
    expect(within(editor).getByLabelText('Remove row 1')).toBeDisabled();
    fireEvent.click(within(editor).getByRole('button', { name: 'Save statement' }));
    expect(mutates.save.mock.calls[0][0]).toMatchObject({ id: 't-1' });
  });

  it('shows the statements but no designing without accounting:report', () => {
    perms.report = false;
    render();
    expect(screen.queryByRole('button', { name: 'New statement' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Edit this statement' })).not.toBeInTheDocument();
  });

  it('writes a value as a figure or a percentage', () => {
    expect(statementValue('132000', false)).toBe('1,32,000.00');
    expect(statementValue('40', true)).toBe('40.00%');
    expect(statementValue(null, false)).toBe('');
  });
});
