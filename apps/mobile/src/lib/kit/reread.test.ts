import { QueryClient } from '@tanstack/react-query';
import { describe, expect, it } from 'vitest';
import { rereadRecord } from './reread';

const KEY = ['orders', 'o1'];
const newClient = () => new QueryClient({ defaultOptions: { queries: { gcTime: Infinity, retry: false } } });
const refusal = (status: number) => ({ isAxiosError: true, response: { status, data: {} } });

describe('reading a record anew', () => {
  it('puts it on the page', async () => {
    const client = newClient();
    client.setQueryData(KEY, { status: 'DRAFT' });
    expect(await rereadRecord(client, KEY, async () => ({ status: 'CONFIRMED' }))).toEqual({ status: 'CONFIRMED' });
    expect(client.getQueryData(KEY)).toEqual({ status: 'CONFIRMED' });
  });

  it('does not take a reading from before the step for the newest', async () => {
    const client = newClient();
    let answerOld: (value: { status: string }) => void = () => undefined;
    const old = client.fetchQuery({ queryKey: KEY, queryFn: () => new Promise<{ status: string }>((resolve) => { answerOld = resolve; }) }).catch(() => undefined);
    await rereadRecord(client, KEY, async () => ({ status: 'CONFIRMED' }));
    answerOld({ status: 'DRAFT' });
    await old;
    expect(client.getQueryData(KEY)).toEqual({ status: 'CONFIRMED' });
  });

  it('says that it is gone, and leaves the page as it is when it cannot be read', async () => {
    const client = newClient();
    client.setQueryData(KEY, { status: 'DRAFT' });
    expect(await rereadRecord(client, KEY, () => Promise.reject(refusal(404)))).toBeNull();
    await expect(rereadRecord(client, KEY, () => Promise.reject(refusal(502)))).rejects.toBeTruthy();
    expect(client.getQueryData(KEY)).toEqual({ status: 'DRAFT' });
  });
});
