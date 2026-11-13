import { isDesktopApp } from '@/platform/desktop';

/**
 * Print a self-contained HTML document (e.g. a label sheet) through the system
 * print dialog.
 *
 * In a browser it opens the document in a pop-up that prints itself and closes,
 * as before. The desktop app cannot open pop-ups, so there (and whenever a
 * browser blocks the pop-up) the document is printed from a hidden iframe on
 * the current page instead. The iframe path runs no script inside the printed
 * document, so the desktop CSP (script-src 'self') does not get in the way.
 */
export function printHtmlDocument(html: string, popupFeatures = 'width=900,height=700'): void {
  if (!isDesktopApp()) {
    const popup = window.open('', '_blank', popupFeatures);
    if (popup) {
      popup.document.write(withAutoPrint(html));
      popup.document.close();
      return;
    }
  }
  void printInHiddenFrame(html);
}

function withAutoPrint(html: string): string {
  const script =
    '<script>window.onload = () => { window.print(); window.onafterprint = () => window.close(); };</script>';
  return html.includes('</body>') ? html.replace('</body>', `${script}</body>`) : html + script;
}

export async function printInHiddenFrame(html: string): Promise<void> {
  const frame = document.createElement('iframe');
  frame.setAttribute('aria-hidden', 'true');
  frame.dataset.printFrame = 'true';
  // Off-screen rather than display:none, which some engines print as blank.
  Object.assign(frame.style, { position: 'fixed', right: '0', bottom: '0', width: '0', height: '0', border: '0' });
  document.body.appendChild(frame);

  const view = frame.contentWindow;
  const doc = frame.contentDocument;
  if (!view || !doc) {
    frame.remove();
    throw new Error('Could not prepare the print view');
  }
  doc.open();
  doc.write(html);
  doc.close();

  // Barcode images are data: URLs; wait until they are decoded so the sheet is complete.
  await Promise.all(
    Array.from(doc.images).map((img) => (img.complete ? Promise.resolve() : img.decode().catch(() => undefined))),
  );

  const cleanup = () => frame.remove();
  view.addEventListener('afterprint', cleanup, { once: true });
  // print() blocks until the dialog closes in most engines; the timer is a fallback.
  window.setTimeout(cleanup, 60_000);
  view.focus();
  view.print();
}
