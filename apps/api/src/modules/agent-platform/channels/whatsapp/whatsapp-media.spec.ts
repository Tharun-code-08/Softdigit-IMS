import { MediaError, WhatsAppAdapter } from './whatsapp.adapter';

const config = { get: jest.fn((key: string) => ({ WHATSAPP_PHONE_NUMBER_ID: '123', WHATSAPP_ACCESS_TOKEN: 'tok' })[key]) };
const json = (body: unknown, ok = true) => ({ ok, status: ok ? 200 : 400, json: async () => body, headers: new Headers() });
const bytes = (buf: Buffer, headers: Record<string, string> = {}) => ({ ok: true, status: 200, arrayBuffer: async () => buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.length), headers: new Headers(headers) });

describe('WhatsAppAdapter.downloadMedia (AI-5)', () => {
  const fetchMock = jest.fn();
  beforeEach(() => {
    fetchMock.mockReset();
    global.fetch = fetchMock as never;
  });

  it('looks the file up, then downloads it from Meta with the token', async () => {
    fetchMock.mockResolvedValueOnce(json({ url: 'https://lookaside.fbsbx.com/whatsapp_business/attachments/?mid=1', mime_type: 'image/jpeg', file_size: 4 })).mockResolvedValueOnce(bytes(Buffer.from('abcd')));
    const out = await new WhatsAppAdapter(config as never).downloadMedia('MEDIA_1', 100);
    expect(out).toEqual({ buffer: Buffer.from('abcd'), mimeType: 'image/jpeg' });
    expect(fetchMock.mock.calls[0][0]).toBe('https://graph.facebook.com/v20.0/MEDIA_1');
    expect(fetchMock.mock.calls[1][1]).toMatchObject({ headers: { authorization: 'Bearer tok' }, redirect: 'error' });
  });

  it('refuses a file over the limit before and after downloading', async () => {
    fetchMock.mockResolvedValueOnce(json({ url: 'https://lookaside.fbsbx.com/x', file_size: 500 }));
    await expect(new WhatsAppAdapter(config as never).downloadMedia('M', 100)).rejects.toMatchObject({ reason: 'too_large' });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    fetchMock.mockResolvedValueOnce(json({ url: 'https://lookaside.fbsbx.com/x' })).mockResolvedValueOnce(bytes(Buffer.alloc(200)));
    await expect(new WhatsAppAdapter(config as never).downloadMedia('M', 100)).rejects.toBeInstanceOf(MediaError);
  });

  it('only downloads from Meta over https, and only valid media ids', async () => {
    for (const url of ['https://evil.example.com/x', 'http://lookaside.fbsbx.com/x', 'https://fbsbx.com.evil.io/x', 'not a url']) {
      fetchMock.mockReset().mockResolvedValueOnce(json({ url }));
      await expect(new WhatsAppAdapter(config as never).downloadMedia('M', 100)).rejects.toMatchObject({ reason: 'invalid' });
      expect(fetchMock).toHaveBeenCalledTimes(1);
    }
    await expect(new WhatsAppAdapter(config as never).downloadMedia('../../me', 100)).rejects.toMatchObject({ reason: 'invalid' });
  });
});
