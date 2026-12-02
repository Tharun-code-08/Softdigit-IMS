import { fireEvent } from '@testing-library/react';

/** Types into a ProductPicker and presses Enter, picking the best match (an exact code comes first). */
export function pickProduct(box: HTMLElement, typed: string) {
  fireEvent.change(box, { target: { value: typed } });
  fireEvent.keyDown(box, { key: 'Enter' });
}

/** Opens a ProductPicker's list (as a click does) and returns the option texts. */
export function productOptions(box: HTMLElement): string[] {
  fireEvent.click(box);
  const list = document.getElementById(box.getAttribute('aria-controls') ?? '');
  const texts = Array.from(list?.querySelectorAll('[role="option"]') ?? []).map((o) => o.textContent ?? '');
  fireEvent.keyDown(box, { key: 'Escape' });
  return texts;
}
