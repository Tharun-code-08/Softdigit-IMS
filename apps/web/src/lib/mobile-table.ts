/**
 * Phones show tables as cards. The styles are in mobile.css; this marks up the parts they need, from
 * the table's own header, so every table (the shared <Table> and plain ones) works the same way.
 *
 * A table opts out with data-mobile="scroll" (a statement or matrix read across its columns) or
 * data-mobile="off" (it already fits, or the page draws its own phone layout).
 *
 * A column can ask for its place in the card with data-mobile-cell on its <th>: "title", "amount" (the
 * headline figure, top right), "status", "wide", "corner" (a small remove button) or "hide".
 */
const EMPTY = /^[\s—–-]*$/;
const ACTIONS = /^(actions?|options?)?$/i;
const STATUS = /^(status|state)$/i;
const CONTROLS = 'input:not([type="checkbox"]):not([type="radio"]):not([type="hidden"]), select, textarea, [role="combobox"]';
const MEDIA = 'img, svg, canvas, input, select, textarea, button, a, [role="combobox"], [role="switch"], [role="checkbox"], [role="img"]';

type Mode = 'cards' | 'scroll' | 'off';
const PLACES = new Set(['title', 'amount', 'status', 'wide', 'value', 'actions', 'corner', 'hide']);
const PLAIN_AMOUNT = /^(amount|total)$/i;

function cellText(cell: Element): string {
  return (cell.textContent ?? '').replace(/\s+/g, ' ').trim();
}

function set(el: Element, name: string, value: string | null) {
  if (value === null) {
    if (el.hasAttribute(name)) el.removeAttribute(name);
  } else if (el.getAttribute(name) !== value) el.setAttribute(name, value);
}

/** Cards need one header row that names each column; anything else reads better scrolling. */
export function mobileTableMode(table: HTMLTableElement): Mode {
  const asked = table.dataset.mobile;
  if (asked === 'cards' || asked === 'scroll' || asked === 'off') return asked;
  const head = table.tHead?.rows;
  if (!head || head.length !== 1) return 'scroll';
  const cells = Array.from(head[0].cells);
  if (cells.length < 3 || cells.length > 16 || cells.some((c) => c.colSpan > 1)) return 'scroll';
  return 'cards';
}

function labelRow(row: HTMLTableRowElement, labels: string[], places: (string | null)[]) {
  const cells = Array.from(row.cells);
  set(row, 'role', 'row');
  const full = cells.length === 1 && cells[0].colSpan > 1;
  set(row, 'data-m-row', full ? 'full' : null);
  if (full) return;

  let column = 0;
  let titled = false;
  const asksTitle = places.includes('title');
  let status = false;
  let amount = false;
  for (const cell of cells) {
    const label = labels[column] ?? '';
    const text = cellText(cell);
    const hasMedia = cell.querySelector(MEDIA) !== null;
    const place = cell.colSpan > 1 ? null : places[column] ?? null;
    let role: string;
    // Debit and credit both ask for the headline spot; the first one with a figure gets it.
    if (place === 'amount' && text && !EMPTY.test(text)) {
      role = amount ? 'value' : 'amount';
      amount = true;
    } else if (place) role = place;
    else if (!text && cell.querySelector('input[type="checkbox"], [role="checkbox"]') && !titled) role = 'check';
    else if (column === labels.length - 1 && column > 0 && ACTIONS.test(label) && cell.querySelector('button, a')) role = 'actions';
    else if (cell.querySelector(CONTROLS)) role = titled || asksTitle ? 'field' : 'wide';
    else if (!titled && (!asksTitle || cell.colSpan > 1) && text && !cell.classList.contains('hidden')) role = 'title';
    else if (!status && STATUS.test(label)) role = 'status';
    else role = cell.colSpan > 1 ? 'wide' : 'value';
    if (role === 'title' || role === 'wide') titled = true;
    if (role === 'status') status = true;

    set(cell, 'role', cell.tagName === 'TH' ? 'rowheader' : 'cell');
    set(cell, 'data-m-role', role);
    set(cell, 'data-m-placed', place ? '' : null);
    set(cell, 'data-m-label', label && !['check', 'actions', 'corner'].includes(role) && !(role === 'amount' && PLAIN_AMOUNT.test(label)) ? label : null);
    set(cell, 'data-m-empty', !hasMedia && EMPTY.test(text) ? '' : null);
    column += cell.colSpan;
  }
}

/** Idempotent: writes only attributes that changed, so it can run after every update. */
export function labelTable(table: HTMLTableElement) {
  const mode = mobileTableMode(table);
  set(table, 'data-m-table', mode);
  if (mode !== 'cards') return;

  const head = table.tHead!;
  const headers = Array.from(head.rows[0].cells);
  const labels = headers.map(cellText);
  const places = headers.map((th, i) => {
    const asked = th.dataset.mobileCell;
    if (asked && PLACES.has(asked)) return asked;
    // A last column whose name only screen readers hear ("Remove", "Save") holds the row's actions.
    const spoken = th.querySelector('.sr-only');
    return i > 0 && i === headers.length - 1 && spoken && cellText(spoken) === labels[i] ? 'actions' : null;
  });
  // `display: grid` drops the table meaning screen readers rely on; the roles put it back.
  set(table, 'role', 'table');
  const tools = headers.filter((th) => th.querySelector('button, input, [role="checkbox"]'));
  for (const th of headers) {
    set(th, 'role', 'columnheader');
    set(th, 'data-m-tool', tools.includes(th) ? '' : null);
  }
  set(head, 'data-m-tools', tools.length ? '' : null);
  set(head.rows[0], 'role', 'row');
  for (const section of [head, ...Array.from(table.tBodies), table.tFoot]) if (section) set(section, 'role', 'rowgroup');
  for (const body of Array.from(table.tBodies)) for (const row of Array.from(body.rows)) labelRow(row, labels, places);
  for (const row of Array.from(table.tFoot?.rows ?? [])) {
    let column = 0;
    for (const cell of Array.from(row.cells)) {
      set(cell, 'data-m-label', column > 0 && cellText(cell) ? labels[column + cell.colSpan - 1] || null : null);
      column += cell.colSpan;
    }
  }
}

export function labelTables(root: ParentNode) {
  root.querySelectorAll('table').forEach((table) => labelTable(table));
}
