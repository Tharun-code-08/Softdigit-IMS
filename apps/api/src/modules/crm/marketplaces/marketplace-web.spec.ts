import { MarketplaceRefusal } from './connector';
import { MarketplaceWeb } from './marketplace-web';

describe('asking a marketplace', () => {
  const real = global.fetch;
  afterEach(() => {
    global.fetch = real;
  });

  it('puts the question into the address and follows no redirect', async () => {
    const fetched = jest.fn().mockResolvedValue(new Response('{"CODE":200}', { status: 200 }));
    global.fetch = fetched as never;
    expect(await new MarketplaceWeb().ask('https://market.test/list', { key: 'a+b c', day: '01' })).toEqual({ status: 200, text: '{"CODE":200}' });
    const [url, options] = fetched.mock.calls[0] as [URL, RequestInit];
    expect(url.toString()).toBe('https://market.test/list?key=a%2Bb+c&day=01');
    expect(options).toMatchObject({ redirect: 'error' });
    expect(options.signal).toBeDefined();
  });

  it('says only that there was no answer, without the address, which holds the key', async () => {
    global.fetch = jest.fn().mockRejectedValue(new Error('https://market.test/list?key=secret failed')) as never;
    const error = await new MarketplaceWeb().ask('https://market.test/list', { key: 'secret' }).catch((one: unknown) => one);
    expect(error).toBeInstanceOf(MarketplaceRefusal);
    expect(error).toMatchObject({ why: 'DOWN' });
    expect(String((error as Error).stack)).not.toContain('secret');
  });

  it('stops reading an answer that has no end', async () => {
    const part = new Uint8Array(1024 * 1024);
    let sent = 0;
    const body = new ReadableStream({ pull: (stream) => { sent += 1; stream.enqueue(part); } });
    global.fetch = jest.fn().mockResolvedValue(new Response(body, { status: 200 })) as never;
    await expect(new MarketplaceWeb().ask('https://market.test/list', {})).rejects.toMatchObject({ why: 'DOWN' });
    expect(sent).toBeLessThan(30);
  });
});
