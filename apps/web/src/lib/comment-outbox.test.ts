import { afterEach, describe, expect, it, vi } from 'vitest';

const post = vi.fn();
vi.mock('@/api/client', () => ({ api: { post: (...args: unknown[]) => post(...args), get: vi.fn(), delete: vi.fn() } }));

import { clearOutbox, emptyDraft, failedFile, fileProblem, keptDraft, postComment, uploading } from './comment-outbox';

const file = (name: string) => new File(['x'], name);
const draft = (names: string[], body = 'Quote attached') => ({
  ...emptyDraft(),
  body,
  files: names.map((name) => ({ key: `key-${name}`, file: file(name) })),
});
const made = (names: string[]) => ({
  data: { data: { id: 'c1', files: names.map((name) => ({ id: `file-${name}`, key: `key-${name}`, name, state: 'PENDING' })) } },
});

afterEach(() => {
  post.mockReset();
  clearOutbox();
});

describe('postComment', () => {
  it('sends the comment, then each file in order', async () => {
    post.mockResolvedValueOnce(made(['a.pdf', 'b.pdf'])).mockResolvedValue({ data: {} });
    const value = draft(['a.pdf', 'b.pdf']);

    expect(await postComment('purchase-orders', 'po1', value)).toEqual({ sent: true, failed: 0 });

    expect(post.mock.calls.map(([url]) => url)).toEqual([
      '/purchase-orders/po1/comments',
      '/purchase-orders/po1/comments/c1/files/file-a.pdf',
      '/purchase-orders/po1/comments/c1/files/file-b.pdf',
    ]);
    expect(post.mock.calls[0][1]).toEqual({
      key: value.key,
      body: 'Quote attached',
      files: [
        { key: 'key-a.pdf', name: 'a.pdf', size: 1 },
        { key: 'key-b.pdf', name: 'b.pdf', size: 1 },
      ],
    });
    expect((post.mock.calls[1][1] as FormData).get('file')).toBeInstanceOf(File);
    expect(post.mock.calls[1][2]).toMatchObject({ timeout: 120_000 });
    expect(keptDraft('purchase-orders', 'po1')).toBeUndefined();
  });

  it('keeps a file that did not upload, and goes on with the others', async () => {
    post.mockResolvedValueOnce(made(['a.pdf', 'b.pdf'])).mockRejectedValueOnce(new Error('offline')).mockResolvedValue({ data: {} });

    expect(await postComment('products', 'p1', draft(['a.pdf', 'b.pdf']))).toEqual({ sent: true, failed: 1 });

    expect(post).toHaveBeenCalledTimes(3);
    expect(failedFile('file-a.pdf')?.name).toBe('a.pdf');
    expect(failedFile('file-b.pdf')).toBeUndefined();
  });

  it('keeps the draft when the comment itself does not go, without throwing', async () => {
    post.mockRejectedValueOnce(new Error('offline'));
    const value = draft(['a.pdf']);

    expect(await postComment('products', 'p1', value)).toMatchObject({ sent: false, failed: 0 });

    expect(keptDraft('products', 'p1')).toBe(value);
    expect(post).toHaveBeenCalledTimes(1);
  });

  it('calls nothing for an empty draft', async () => {
    expect(await postComment('products', 'p1', draft([], '   '))).toEqual({ sent: false, failed: 0 });
    expect(post).not.toHaveBeenCalled();
    expect(keptDraft('products', 'p1')).toBeUndefined();
  });

  it('counts the uploads under way, so that leaving the page can be questioned', async () => {
    let finish: () => void = () => undefined;
    post.mockResolvedValueOnce(made(['a.pdf'])).mockReturnValueOnce(new Promise<void>((resolve) => (finish = resolve)));

    const sending = postComment('products', 'p1', draft(['a.pdf']));
    await vi.waitFor(() => expect(uploading()).toBe(1));
    const leaving = new Event('beforeunload', { cancelable: true });
    window.dispatchEvent(leaving);
    expect(leaving.defaultPrevented).toBe(true);

    finish();
    await sending;
    expect(uploading()).toBe(0);
    const later = new Event('beforeunload', { cancelable: true });
    window.dispatchEvent(later);
    expect(later.defaultPrevented).toBe(false);
  });
});

describe('fileProblem', () => {
  it.each(['run.pif', 'run.vbe', 'run.wsh', 'run.wsc', 'run.scf', 'patch.msp', 'app.jnlp', 'tool.psm1', 'logo.svgz', 'page.shtml', 'page.mht', 'page.mhtml', 'page.xht'])(
    'refuses %s',
    (name) => {
      expect(fileProblem(file(name))).toBe(`${name} is a program or script and cannot be attached.`);
    },
  );
});
