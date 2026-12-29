import type { KeyboardEvent, MouseEvent } from 'react';

/** Things inside a row that keep doing only their own job. */
const OWN_JOB = [
  'a', 'button', 'input', 'select', 'textarea', 'label', 'summary', '[contenteditable]',
  '[role="button"]', '[role="link"]', '[role="checkbox"]', '[role="switch"]',
  '[role="combobox"]', '[role="menuitem"]', '[role="option"]', '[data-row-ignore]',
].join(', ');

/** A cell with one of these never opens the record: a miss beside a tick box, or a click on a disabled button
 * (which the styles let through to the cell), is not a wish to leave the list. */
const QUIET_CELL = 'input[type="checkbox"], input[type="radio"], [role="checkbox"], [role="switch"], :disabled';

function hasSelectionIn(row: Element): boolean {
  const selection = window.getSelection();
  if (!selection || selection.isCollapsed || selection.rangeCount === 0) return false;
  return selection.getRangeAt(0).intersectsNode(row);
}

function isOpenClick(event: MouseEvent<HTMLElement>): boolean {
  if (event.defaultPrevented || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return false;
  const row = event.currentTarget;
  const target = event.target as Element;
  // A click in a menu or window of the row reaches it too, though it is drawn elsewhere on the page.
  if (!row.contains(target)) return false;
  const control = target.closest(OWN_JOB);
  if (control && control !== row && row.contains(control)) return false;
  if (target.closest('td')?.querySelector(QUIET_CELL)) return false;
  return !hasSelectionIn(row);
}

export type RowOpenProps = {
  tabIndex?: number;
  'data-row-open'?: '';
  onClick?: (event: MouseEvent<HTMLElement>) => void;
  onKeyDown?: (event: KeyboardEvent<HTMLElement>) => void;
};

/**
 * Makes a whole list row open its record, the same way the row's View button or name link does.
 * Spread it on the row. With nothing to open (no view, or no permission) the row is left as it was.
 */
export function rowOpenProps(onOpen: (() => void) | false | null | undefined): RowOpenProps {
  if (!onOpen) return {};
  return {
    tabIndex: 0,
    'data-row-open': '',
    onClick: (event) => {
      if (isOpenClick(event)) onOpen();
    },
    onKeyDown: (event) => {
      if ((event.key !== 'Enter' && event.key !== ' ') || event.target !== event.currentTarget || event.defaultPrevented) return;
      // Otherwise the same key press would also press whatever the opened view focuses.
      event.preventDefault();
      onOpen();
    },
  };
}
