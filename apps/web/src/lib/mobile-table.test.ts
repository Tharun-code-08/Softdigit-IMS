import { afterEach, describe, expect, it } from 'vitest';
import { labelTable, labelTables, mobileTableMode } from './mobile-table';

function table(html: string, attrs = ''): HTMLTableElement {
  document.body.innerHTML = `<table ${attrs}>${html}</table>`;
  return document.querySelector('table')!;
}
const HEAD = '<thead><tr><th>Invoice</th><th>Customer</th><th>Status</th><th>Due</th><th>Actions</th></tr></thead>';
const role = (el: Element) => el.getAttribute('data-m-role');

describe('mobile tables', () => {
  afterEach(() => { document.body.innerHTML = ''; });

  it('names each cell after its column and gives title, status and actions their places', () => {
    const t = table(`${HEAD}<tbody><tr><td>INV-1</td><td>Asha</td><td>Paid</td><td>—</td><td><button>Open</button></td></tr></tbody>`);
    labelTable(t);
    const cells = [...t.tBodies[0].rows[0].cells];
    expect(t.dataset.mTable).toBe('cards');
    expect(cells.map(role)).toEqual(['title', 'value', 'status', 'value', 'actions']);
    expect(cells[1].getAttribute('data-m-label')).toBe('Customer');
    expect(cells[3].hasAttribute('data-m-empty')).toBe(true);
    expect(cells[4].hasAttribute('data-m-empty')).toBe(false);
  });

  it('shows a cell again once it has a value', () => {
    const t = table(`${HEAD}<tbody><tr><td>INV-1</td><td>—</td><td>Paid</td><td></td><td></td></tr></tbody>`);
    labelTable(t);
    const cell = t.tBodies[0].rows[0].cells[1];
    expect(cell.hasAttribute('data-m-empty')).toBe(true);
    cell.textContent = 'Asha';
    labelTable(t);
    expect(cell.hasAttribute('data-m-empty')).toBe(false);
  });

  it('keeps cells holding a control, an amount of zero or a negative amount', () => {
    const t = table(`${HEAD}<tbody><tr><td>A</td><td><input></td><td>0</td><td>-5</td><td></td></tr></tbody>`);
    labelTable(t);
    const cells = [...t.tBodies[0].rows[0].cells];
    expect(role(cells[1])).toBe('field');
    expect(cells.slice(0, 4).some((c) => c.hasAttribute('data-m-empty'))).toBe(false);
  });

  it('counts columns past a cell that spans several, and leaves message rows whole', () => {
    const t = table(`${HEAD}<tbody><tr><td colspan="2">Total</td><td>Open</td><td>9</td><td></td></tr><tr><td colspan="5">No invoices yet</td></tr></tbody>`);
    labelTable(t);
    expect(t.tBodies[0].rows[0].cells[1].getAttribute('data-m-label')).toBe('Status');
    expect(t.tBodies[0].rows[1].dataset.mRow).toBe('full');
  });

  it('keeps sort buttons reachable and the table meaning for screen readers', () => {
    const t = table('<thead><tr><th><button>Name</button></th><th>Code</th><th>City</th></tr></thead><tbody><tr><td>A</td><td>1</td><td>X</td></tr></tbody>');
    labelTable(t);
    expect(t.tHead!.hasAttribute('data-m-tools')).toBe(true);
    expect(t.tHead!.rows[0].cells[0].hasAttribute('data-m-tool')).toBe(true);
    expect(t.tHead!.rows[0].cells[1].hasAttribute('data-m-tool')).toBe(false);
    expect(t.getAttribute('role')).toBe('table');
    expect(t.tBodies[0].rows[0].cells[1].getAttribute('role')).toBe('cell');
  });

  it('scrolls tables with grouped or missing headers, and follows what the page asks for', () => {
    expect(mobileTableMode(table('<thead><tr><th colspan="2">A</th><th>B</th><th>C</th></tr></thead>'))).toBe('scroll');
    expect(mobileTableMode(table('<tbody><tr><td>1</td></tr></tbody>'))).toBe('scroll');
    expect(mobileTableMode(table(HEAD, 'data-mobile="off"'))).toBe('off');
    expect(mobileTableMode(table(HEAD, 'data-mobile="scroll"'))).toBe('scroll');
  });

  it('writes nothing the second time, so it cannot loop with its observer', async () => {
    const t = table(`${HEAD}<tbody><tr><td>INV-1</td><td>Asha</td><td>Paid</td><td></td><td></td></tr></tbody>`);
    labelTables(document);
    let writes = 0;
    const observer = new MutationObserver((records) => { writes += records.length; });
    observer.observe(t, { attributes: true, subtree: true, childList: true });
    labelTables(document);
    await Promise.resolve();
    observer.disconnect();
    expect(writes).toBe(0);
  });

  it('puts a column where its header asks, and gives the headline spot to the side that has a figure', () => {
    const t = table('<thead><tr><th>Date</th><th data-mobile-cell="title">Number</th><th data-mobile-cell="amount">Debit</th><th data-mobile-cell="amount">Credit</th></tr></thead><tbody><tr><td>3 Dec</td><td>JE-1</td><td></td><td>50.00</td></tr><tr><td>3 Dec</td><td>JE-2</td><td>20.00</td><td>0.00</td></tr></tbody>');
    labelTable(t);
    const roles = (row: number) => [...t.tBodies[0].rows[row].cells].map(role);
    expect(roles(0)[1]).toBe('title');
    expect(roles(0)[3]).toBe('amount');
    expect(roles(1)[2]).toBe('amount');
    expect(roles(1).filter((r) => r === 'amount')).toHaveLength(1);
  });

  it('keeps a cell whose only content is a picture with a name, such as a coloured access dot', () => {
    const t = table('<thead><tr><th>Permission</th><th>Owner</th><th>Note</th></tr></thead><tbody><tr><td>Edit</td><td><span role="img" aria-label="Full access"></span></td><td></td></tr></tbody>');
    labelTable(t);
    const cells = t.tBodies[0].rows[0].cells;
    expect(cells[1].hasAttribute('data-m-empty')).toBe(false);
    expect(cells[2].hasAttribute('data-m-empty')).toBe(true);
  });
});
