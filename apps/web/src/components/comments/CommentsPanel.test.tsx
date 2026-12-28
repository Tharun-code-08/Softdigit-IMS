import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const get = vi.fn();
const post = vi.fn();
const del = vi.fn();
vi.mock('@/api/client', () => ({
  api: {
    get: (...args: unknown[]) => get(...args),
    post: (...args: unknown[]) => post(...args),
    delete: (...args: unknown[]) => del(...args),
  },
}));

import { clearOutbox, emptyDraft, postComment } from '@/lib/comment-outbox';
import { useAuthStore } from '@/store/authStore';
import { CommentsPanel } from './CommentsPanel';

const comment = (over: Record<string, unknown> = {}) => ({
  id: 'c1',
  source: 'RECORD',
  author: { id: 'me', name: 'Asha' },
  body: 'Two boxes were wet',
  createdAt: '2027-03-01T10:00:00.000Z',
  deleted: null,
  canDelete: false,
  files: [],
  ...over,
});
const file = (over: Record<string, unknown> = {}) => ({
  id: 'f1',
  key: 'k1',
  name: 'photo.jpg',
  size: 2048,
  state: 'READY',
  preview: 'image',
  ...over,
});
const listed = (...rows: unknown[]) => get.mockResolvedValue({ data: { data: rows } });

function show(props: { hideApproval?: boolean } = {}) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <CommentsPanel kind="goods-receipts" recordId="gr1" {...props} />
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  useAuthStore.setState({ user: { id: 'me' } as never });
});
afterEach(() => {
  get.mockReset();
  post.mockReset();
  del.mockReset();
  clearOutbox();
});

describe('CommentsPanel', () => {
  it('shows each comment with its author, text and files', async () => {
    listed(comment({ files: [file(), file({ id: 'f2', name: 'list.xlsx', preview: null })] }));
    show();

    expect(await screen.findByText('Two boxes were wet')).toBeInTheDocument();
    expect(screen.getByText('Asha')).toBeInTheDocument();
    expect(screen.getByText(/2027/)).toBeInTheDocument();
    expect(screen.getByText('photo.jpg')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'View photo.jpg' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Download list.xlsx' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'View list.xlsx' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Delete comment' })).not.toBeInTheDocument();
    expect(get).toHaveBeenCalledWith('/goods-receipts/gr1/comments');
  });

  it('says who deleted a comment, and keeps nothing of it', async () => {
    listed(comment({ body: null, deleted: { at: '2027-03-02T10:00:00.000Z', byName: 'Ravi' } }));
    show();
    expect(await screen.findByText(/Deleted by Ravi/)).toBeInTheDocument();
  });

  it('deletes a comment only after asking, and only where allowed', async () => {
    listed(comment({ canDelete: true }));
    del.mockResolvedValue({ data: {} });
    show();

    fireEvent.click(await screen.findByRole('button', { name: 'Delete comment' }));
    expect(del).not.toHaveBeenCalled();
    fireEvent.click(within(screen.getByRole('alertdialog')).getByRole('button', { name: 'Delete' }));
    await waitFor(() => expect(del).toHaveBeenCalledWith('/goods-receipts/gr1/comments/c1'));
  });

  it('marks comments written on the approval, or leaves them out', async () => {
    listed(comment({ id: 'a1', source: 'APPROVAL', body: 'Ok to order' }));
    const first = show();
    expect(await screen.findByText('Ok to order')).toBeInTheDocument();
    expect(screen.getByText('On the approval')).toBeInTheDocument();
    first.unmount();

    show({ hideApproval: true });
    expect(await screen.findByText('No comments yet.')).toBeInTheDocument();
    expect(screen.queryByText('Ok to order')).not.toBeInTheDocument();
  });

  it('posts what is written and empties the box', async () => {
    listed();
    post.mockResolvedValue({ data: { data: comment() } });
    show();
    expect(await screen.findByText('No comments yet.')).toBeInTheDocument();

    const add = screen.getByRole('button', { name: 'Post comment' });
    expect(add).toBeDisabled();
    fireEvent.change(screen.getByLabelText('Comment'), { target: { value: 'Counted twice' } });
    fireEvent.click(add);

    await waitFor(() => expect(screen.getByLabelText('Comment')).toHaveValue(''));
    expect(post.mock.calls[0][0]).toBe('/goods-receipts/gr1/comments');
    expect(post.mock.calls[0][1]).toMatchObject({ body: 'Counted twice' });
  });

  it('keeps what is written when it cannot be sent, and says so', async () => {
    listed();
    post.mockRejectedValue(new Error('Network Error'));
    show();
    fireEvent.change(await screen.findByLabelText('Comment'), { target: { value: 'Counted twice' } });
    fireEvent.click(screen.getByRole('button', { name: 'Post comment' }));

    expect(await screen.findByRole('alert')).toHaveTextContent('Could not reach the API');
    expect(screen.getByLabelText('Comment')).toHaveValue('Counted twice');
  });

  it('starts with a draft that did not go from the form that made the record', async () => {
    post.mockRejectedValueOnce(new Error('offline'));
    await postComment('goods-receipts', 'gr1', { ...emptyDraft(), body: 'From the form' });
    listed();
    show();
    expect(await screen.findByLabelText('Comment')).toHaveValue('From the form');
  });

  it('offers to try a failed upload again', async () => {
    post
      .mockResolvedValueOnce({ data: { data: { id: 'c1', files: [{ id: 'f1', key: 'k1' }] } } })
      .mockRejectedValueOnce(new Error('offline'))
      .mockResolvedValue({ data: {} });
    await postComment('goods-receipts', 'gr1', { ...emptyDraft(), files: [{ key: 'k1', file: new File(['x'], 'photo.jpg') }] });
    listed(comment({ files: [file({ state: 'PENDING', preview: null })] }));
    show();

    fireEvent.click(await screen.findByRole('button', { name: 'Try photo.jpg again' }));

    await waitFor(() => expect(post).toHaveBeenCalledTimes(3));
    expect(post.mock.calls[2][0]).toBe('/goods-receipts/gr1/comments/c1/files/f1');
  });

  it('asks its author to choose a lost file again, and tells others it is not there', async () => {
    listed(comment({ files: [file({ state: 'PENDING', preview: null })] }));
    post.mockResolvedValue({ data: {} });
    const first = show();
    expect(await screen.findByText('Not uploaded, choose the file again')).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('Choose photo.jpg again'), { target: { files: [new File(['x'], 'photo.jpg')] } });
    await waitFor(() => expect(post.mock.calls[0]?.[0]).toBe('/goods-receipts/gr1/comments/c1/files/f1'));
    first.unmount();

    useAuthStore.setState({ user: { id: 'other' } as never });
    show();
    expect(await screen.findByText('Not uploaded yet')).toBeInTheDocument();
    expect(screen.queryByLabelText('Choose photo.jpg again')).not.toBeInTheDocument();
  });

  it('lets whoever may delete remove a file that never arrived', async () => {
    listed(comment({ canDelete: true, files: [file({ state: 'PENDING', preview: null })] }));
    del.mockResolvedValue({ data: {} });
    show();

    fireEvent.click(await screen.findByRole('button', { name: 'Delete photo.jpg' }));
    fireEvent.click(within(screen.getByRole('alertdialog')).getByRole('button', { name: 'Delete' }));

    await waitFor(() => expect(del).toHaveBeenCalledWith('/goods-receipts/gr1/comments/c1/files/f1'));
  });

  it('offers no delete for a missing file to someone who may not', async () => {
    listed(comment({ files: [file({ state: 'PENDING', preview: null })] }));
    show();
    expect(await screen.findByText('Not uploaded, choose the file again')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Delete photo.jpg' })).not.toBeInTheDocument();
  });

  it('says which file is uploading while a comment is being posted', async () => {
    listed();
    let finish: () => void = () => undefined;
    post.mockImplementationOnce(async (_url: string, body: { files: { key: string }[] }) => ({
      data: { data: { id: 'c1', files: body.files.map((row, i) => ({ id: `f${i + 1}`, key: row.key })) } },
    }));
    post.mockImplementation(() => new Promise<void>((resolve) => (finish = resolve)));
    show();

    fireEvent.change(await screen.findByLabelText('Attach files'), {
      target: { files: [new File(['x'], 'a.pdf'), new File(['x'], 'b.pdf')] },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Post comment' }));

    expect(await screen.findByRole('button', { name: 'Uploading 1 of 2…' })).toBeDisabled();
    finish();
    expect(await screen.findByRole('button', { name: 'Uploading 2 of 2…' })).toBeDisabled();
    finish();
    expect(await screen.findByRole('button', { name: 'Post comment' })).toBeInTheDocument();
  });

  it('says when comments cannot be loaded', async () => {
    get.mockRejectedValue(new Error('Network Error'));
    show();
    expect(await screen.findByRole('alert')).toHaveTextContent('Could not reach the API');
  });
});
