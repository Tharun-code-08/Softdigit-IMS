import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const post = vi.hoisted(() => vi.fn());
const warning = vi.hoisted(() => vi.fn());
vi.mock('@/lib/comment-outbox', async (original) => ({ ...(await original<typeof import('@/lib/comment-outbox')>()), postComment: post }));
vi.mock('sonner', () => ({ toast: { warning } }));

import { clearOutbox } from '@/lib/comment-outbox';
import { useAuthStore } from '@/store/authStore';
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

  describe('on a form that keeps its entries when the person leaves it', () => {
    const leaveAndReturn = (keep: boolean, meanwhile?: (result: ReturnType<typeof renderKept>['result']) => void) => {
      const first = renderKept(keep);
      act(() => first.result.current.setDraft({ ...first.result.current.draft, body: 'Challan attached', files: [{ key: 'f1', file: new File(['x'], 'challan.jpg') }] }));
      meanwhile?.(first.result);
      first.unmount();
      return renderKept(keep).result;
    };
    const renderKept = (keep: boolean) => renderHook(() => useCommentOnCreate('goods-issues', true, keep));

    afterEach(() => clearOutbox());

    it('brings back the comment and its files', () => {
      const result = leaveAndReturn(true);
      expect(result.current.draft.body).toBe('Challan attached');
      expect(result.current.draft.files.map((f) => f.file.name)).toEqual(['challan.jpg']);
    });

    it('does not on a form that starts empty', () => {
      expect(leaveAndReturn(false).current.written).toBe(false);
    });

    it('does not bring it into another workspace of the same person', () => {
      const inWorkspace = (companyId: string) => useAuthStore.setState({ user: { id: 'u1', companyId } as never });
      inWorkspace('c1');
      const first = renderKept(true);
      act(() => first.result.current.setDraft({ ...first.result.current.draft, body: 'Challan attached' }));
      first.unmount();
      inWorkspace('c2');
      expect(renderKept(true).result.current.written).toBe(false);
      useAuthStore.setState({ user: null });
    });

    it('sends what was typed while the record was being made, and keeps none of it for the next', async () => {
      const first = renderKept(true);
      // The page calls the send it had when Save was pressed.
      const pressed = first.result.current.send;
      act(() => first.result.current.setDraft({ ...first.result.current.draft, body: 'Typed while saving' }));
      await act(() => pressed('gi1'));
      expect(post).toHaveBeenCalledWith('goods-issues', 'gi1', expect.objectContaining({ body: 'Typed while saving' }), expect.any(Function));
      first.unmount();
      expect(renderKept(true).result.current.written).toBe(false);
    });

    it('forgets it when the draft is discarded', () => {
      const result = leaveAndReturn(true, (first) => act(() => first.current.clear()));
      expect(result.current.written).toBe(false);
    });

    it('forgets it once it is sent', async () => {
      const first = renderKept(true);
      act(() => first.result.current.setDraft({ ...first.result.current.draft, body: 'Challan attached' }));
      await act(() => first.result.current.send('gi1'));
      first.unmount();
      expect(renderKept(true).result.current.written).toBe(false);
    });
  });
});
