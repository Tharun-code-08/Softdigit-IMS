import { WhatsAppAdapter } from './whatsapp.adapter';

function adapter() {
  const values: Record<string, string> = { WHATSAPP_PHONE_NUMBER_ID: '123', WHATSAPP_ACCESS_TOKEN: 'token' };
  return new WhatsAppAdapter({ get: jest.fn((key: string) => values[key]) } as never);
}

describe('WhatsAppAdapter.downloadMedia', () => {
  const realFetch = global.fetch;
  afterEach(() => {
    global.fetch = realFetch;
  });

  it('looks the media up, then downloads it with the access token', async () => {
    const fetchMock = jest
      .fn()
      .mockResolvedValueOnce({ ok: true, json: async () => ({ url: 'https://lookaside.example/file', mime_type: 'image/png', file_size: 4 }) })
      .mockResolvedValueOnce({ ok: true, headers: new Headers(), arrayBuffer: async () => new Uint8Array([1, 2, 3, 4]).buffer });
    global.fetch = fetchMock as never;
    const result = await adapter().downloadMedia('MEDIA_1', 1024);
    expect(result).toEqual({ buffer: Buffer.from([1, 2, 3, 4]), mimeType: 'image/png', size: 4 });
    expect(fetchMock.mock.calls[0][0]).toBe('https://graph.facebook.com/v20.0/MEDIA_1');
    expect(fetchMock.mock.calls[1][1].headers).toEqual({ authorization: 'Bearer token' });
  });

  it('refuses a file over the limit before downloading it', async () => {
    const fetchMock = jest.fn().mockResolvedValueOnce({ ok: true, json: async () => ({ url: 'https://x.example/f', file_size: 50_000_000 }) });
    global.fetch = fetchMock as never;
    expect(await adapter().downloadMedia('MEDIA_2', 1024)).toEqual({ tooLarge: true });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('refuses odd media ids and non-https download links', async () => {
    const fetchMock = jest.fn().mockResolvedValueOnce({ ok: true, json: async () => ({ url: 'http://insecure.example/f', file_size: 1 }) });
    global.fetch = fetchMock as never;
    expect(await adapter().downloadMedia('../etc/passwd', 1024)).toBeNull();
    expect(await adapter().downloadMedia('MEDIA_3', 1024)).toBeNull();
  });
});
