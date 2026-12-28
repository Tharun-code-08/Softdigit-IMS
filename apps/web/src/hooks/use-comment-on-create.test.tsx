import { act, renderHook } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const post = vi.hoisted(() => vi.fn());
const warning = vi.hoisted(() => vi.fn());
vi.mock('@/lib/comment-outbox', async (original) => ({ ...(await original<typeof import('@/lib/comment-outbox')>()), postComment: post }));
vi.mock('sonner', () => ({ toast: { warning } }));

import { useCommentOnCreate } from './use-comment-on-create';

const render = () => renderHook(({ open }) => useCommentOnCreate('goods-receipts', open), { initialProps: { open: true } });
const write = (result: ReturnType<typeof render>['result'], body: string) =>
  act(() => result.current.setDraft({ ...result.current.draft, body }));

beforeEach(() => {
  post.mockReset().mockResolvedValue({ sent: true, failed: 0 });
  warning.mockReset();
});

describe('useCommentOnCreate', () => {
  it('sends nothing when nothing was written', async () => {
    const { result } = render();
    await act(() => result.current.send('gr1'));
    expect(post).not.toHaveBeenCalled();
    expect(warning).not.toHaveBeenCalled();
  });

  it('sends what was written to the new record, once', async () => {
    const { result } = render();
    write(result, 'Two boxes wet');
    await act(() => result.current.send('gr1'));
    expect(post).toHaveBeenCalledWith('goods-receipts', 'gr1', expect.objectContaining({ body: 'Two boxes wet' }), expect.any(Function));
    await act(() => result.current.send('gr1'));
    expect(post).toHaveBeenCalledTimes(1);
    expect(warning).not.toHaveBeenCalled();
  });

  it.each([
    [{ sent: true, failed: 1 }, 'Saved. Some files were not uploaded; open the record to try again.'],
    [{ sent: false, failed: 0 }, 'Saved. Your comment was not posted; open the record to try again.'],
  ])('warns when not all of it arrived', async (outcome, message) => {
    post.mockResolvedValue(outcome);
    const { result } = render();
    write(result, 'Two boxes wet');
    await act(() => result.current.send('gr1'));
    expect(warning).toHaveBeenCalledWith(message);
  });

  it('is busy while sending', async () => {
    let finish: (value: unknown) => void = () => undefined;
    post.mockReturnValue(new Promise((resolve) => (finish = resolve)));
    const { result } = render();
    write(result, 'Two boxes wet');
    let sending: Promise<void>;
    act(() => {
      sending = result.current.send('gr1');
    });
    expect(result.current.sending).toBe(true);
    await act(async () => {
      finish({ sent: true, failed: 0 });
      await sending;
    });
    expect(result.current.sending).toBe(false);
  });

  it('says which file is uploading', async () => {
    let finish: (value: unknown) => void = () => undefined;
    post.mockImplementation((_kind, _id, _draft, onFile: (n: number, total: number) => void) => {
      onFile(2, 3);
      return new Promise((resolve) => (finish = resolve));
    });
    const { result } = render();
    write(result, 'Two boxes wet');
    let sending: Promise<void>;
    act(() => {
      sending = result.current.send('gr1');
    });
    expect(result.current.progress).toBe('Uploading 2 of 3…');
    await act(async () => {
      finish({ sent: true, failed: 0 });
      await sending;
    });
    expect(result.current.progress).toBe('');
  });

  it('forgets what was written when the form is closed', () => {
    const { result, rerender } = render();
    write(result, 'Two boxes wet');
    rerender({ open: false });
    rerender({ open: true });
    expect(result.current.draft.body).toBe('');
  });
});
