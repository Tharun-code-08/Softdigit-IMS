import { beforeEach, describe, expect, it, vi } from 'vitest';

const post = vi.hoisted(() => vi.fn());
vi.mock('@/api/client', () => ({ api: { post, get: vi.fn() } }));

import { assistantApi } from './assistant';

describe('assistantApi', () => {
  beforeEach(() => post.mockReset().mockResolvedValue({ data: { data: { status: 'ok', reply: 'Hi' } } }));

  it('sends history as role, text and signature only', async () => {
    await assistantApi.ask('next', [
      { role: 'user', text: '', files: ['items.xlsx'] },
      { role: 'assistant', text: 'Draft ready', sig: 's1', draft: { id: 'd1', number: 1, summary: 'x', state: 'pending' } },
    ]);
    expect(post).toHaveBeenCalledWith('/assistant/chat', {
      message: 'next',
      history: [
        { role: 'user', text: '(sent items.xlsx)' },
        { role: 'assistant', text: 'Draft ready', sig: 's1' },
      ],
    });
  });

  it('sends files as multipart with the message and history', async () => {
    const file = new File(['a,b'], 'items.csv', { type: 'text/csv' });
    await assistantApi.askWithFiles('add these', [{ role: 'user', text: 'hi' }], [file]);
    const [url, form] = post.mock.calls[0] as [string, FormData];
    expect(url).toBe('/assistant/chat/files');
    expect(form.get('message')).toBe('add these');
    expect(JSON.parse(String(form.get('history')))).toEqual([{ role: 'user', text: 'hi' }]);
    expect((form.get('files') as File).name).toBe('items.csv');
  });

  it('approves and cancels drafts by id', async () => {
    await assistantApi.approve('d1');
    await assistantApi.cancel('d2');
    expect(post.mock.calls.map((c) => c[0])).toEqual(['/assistant/tasks/d1/approve', '/assistant/tasks/d2/cancel']);
  });
});
