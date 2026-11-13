import { afterEach, describe, expect, it, vi } from 'vitest';
import { printHtmlDocument, printInHiddenFrame } from './print-html';

const SHEET = '<!DOCTYPE html><html><head><title>Labels</title></head><body><div class="sheet"><div class="label">A</div></div></body></html>';

/** Stub print() on any iframe the code under test creates. */
function watchFrames() {
  const prints: string[] = [];
  const observer = new MutationObserver((records) => {
    for (const record of records) {
      record.addedNodes.forEach((node) => {
        if (node instanceof HTMLIFrameElement && node.contentWindow) {
          const frame = node;
          node.contentWindow.print = () => {
            prints.push(frame.contentDocument?.body.innerHTML ?? '');
          };
        }
      });
    }
  });
  observer.observe(document.body, { childList: true });
  return { prints, stop: () => observer.disconnect() };
}

describe('printHtmlDocument', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    delete (window as { isTauri?: boolean }).isTauri;
    document.querySelectorAll('iframe').forEach((f) => f.remove());
  });

  it('uses a self-printing pop-up in the browser', () => {
    const write = vi.fn();
    const close = vi.fn();
    const open = vi.spyOn(window, 'open').mockReturnValue({ document: { write, close } } as unknown as Window);
    printHtmlDocument(SHEET);
    expect(open).toHaveBeenCalledWith('', '_blank', 'width=900,height=700');
    expect(write.mock.calls[0][0]).toContain('window.print()');
    expect(close).toHaveBeenCalled();
    expect(document.querySelector('iframe')).toBeNull();
  });

  it('prints from a hidden frame when the pop-up is blocked', async () => {
    vi.spyOn(window, 'open').mockReturnValue(null);
    const frames = watchFrames();
    printHtmlDocument(SHEET);
    await vi.waitFor(() => expect(frames.prints).toHaveLength(1));
    frames.stop();
    expect(frames.prints[0]).toContain('class="label"');
  });

  it('never opens a pop-up in the desktop app and runs no script in the printed page', async () => {
    (window as { isTauri?: boolean }).isTauri = true;
    const open = vi.spyOn(window, 'open');
    const frames = watchFrames();
    printHtmlDocument(SHEET);
    await vi.waitFor(() => expect(frames.prints).toHaveLength(1));
    frames.stop();
    expect(open).not.toHaveBeenCalled();
    expect(frames.prints[0]).not.toContain('<script');
  });

  it('removes the frame after printing', async () => {
    const frames = watchFrames();
    await printInHiddenFrame(SHEET);
    frames.stop();
    const frame = document.querySelector<HTMLIFrameElement>('iframe[data-print-frame]');
    expect(frame).not.toBeNull();
    frame!.contentWindow!.dispatchEvent(new Event('afterprint'));
    expect(document.querySelector('iframe[data-print-frame]')).toBeNull();
  });
});
