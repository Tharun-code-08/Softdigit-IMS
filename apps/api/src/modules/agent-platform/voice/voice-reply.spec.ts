import { spokenLanguage, spokenText } from './text-to-speech.service';
import { VoiceReplyService } from './voice-reply.service';

describe('what a reply sounds like read aloud', () => {
  it('drops WhatsApp formatting, emoji and links, and says rupees', () => {
    expect(spokenText('📦 *Rice 25kg*: 40 bags\n• Sugar: ₹1,200\n\nOpen it: https://app.example.com/x')).toBe('Rice 25kg: 40 bags, Sugar: rupees 1,200. Open it:');
  });

  it('cuts a long reply at a sentence and points to the written one', () => {
    const long = Array.from({ length: 60 }, (_, i) => `Line ${i} has some words in it.`).join(' ');
    const said = spokenText(long);
    expect(said.length).toBeLessThan(1000);
    expect(said.endsWith('The full details are in the message.')).toBe(true);
  });
});

describe('VoiceReplyService', () => {
  const realFetch = global.fetch;
  afterEach(() => {
    global.fetch = realFetch;
  });

  function harness(reply: { body: string } | null) {
    const prisma = { message: { findFirst: jest.fn(async () => reply) } };
    const tts = { available: () => true, voice: () => 'Kajal', costMicros: (n: number) => n * 16, speak: jest.fn(async (text: string) => ({ audio: Buffer.from('ogg'), mimeType: 'audio/ogg', characters: text.length })) };
    const usage = { record: jest.fn(async () => 'row') };
    const config = { get: (k: string) => ({ WHATSAPP_PHONE_NUMBER_ID: 'PN1', WHATSAPP_ACCESS_TOKEN: 'tok' })[k] };
    const calls: Array<{ url: string; body: unknown }> = [];
    global.fetch = jest.fn(async (url: string, init: { body: unknown }) => {
      calls.push({ url, body: init.body });
      return new Response(JSON.stringify(String(url).endsWith('/media') ? { id: 'MEDIA9' } : { messages: [{ id: 'wamid.x' }] }), { status: 200 });
    }) as never;
    const service = new VoiceReplyService(prisma as never, tts as never, usage as never, config as never);
    return { service, prisma, tts, usage, calls };
  }
  const input = { companyId: 'c1', userId: 'u1', conversationId: 'conv1', after: new Date('2026-12-12T10:00:00Z'), to: '919800000000' };

  it('reads the reply aloud, uploads it and sends it as a WhatsApp audio message, charged to the person', async () => {
    const h = harness({ body: 'Rice: 40 bags.' });
    await expect(h.service.speakReplyTo(input, 50, 5)).resolves.toBe(true);
    expect(h.prisma.message.findFirst).toHaveBeenCalledWith(expect.objectContaining({ where: expect.objectContaining({ conversationId: 'conv1', direction: 'OUT', status: 'SENT', createdAt: { gt: input.after } }) }));
    expect(h.tts.speak).toHaveBeenCalledWith('Rice: 40 bags.');
    expect(h.calls.map((c) => c.url)).toEqual(['https://graph.facebook.com/v20.0/PN1/media', 'https://graph.facebook.com/v20.0/PN1/messages']);
    expect(JSON.parse(h.calls[1]!.body as string)).toEqual({ messaging_product: 'whatsapp', to: '919800000000', type: 'audio', audio: { id: 'MEDIA9' } });
    expect(h.usage.record).toHaveBeenCalledWith(expect.objectContaining({ userId: 'u1', costMicros: 14 * 16, model: 'polly-neural-kajal', purpose: 'WHATSAPP' }));
  });

  it('gives up quietly when no reply comes', async () => {
    const h = harness(null);
    await expect(h.service.speakReplyTo(input, 20, 5)).resolves.toBe(false);
    expect(h.tts.speak).not.toHaveBeenCalled();
    expect(h.calls).toHaveLength(0);
  });
});

describe('spokenLanguage', () => {
  it('reads Hindi as Hindi, even with English words in it', () => {
    expect(spokenLanguage('You have 39 bags of rice.')).toBe('en-IN');
    expect(spokenLanguage('आपके पास चावल के 39 बैग हैं।')).toBe('hi-IN');
    expect(spokenLanguage('आपके पास rice के 24 bags हैं।')).toBe('hi-IN');
  });

  it('does not speak a reply it could only partly read', () => {
    expect(spokenLanguage('உங்களிடம் 39 மூட்டை அரிசி உள்ளது.')).toBeNull();
    expect(spokenLanguage('Rice: 39 bags (அரிசி)')).toBeNull();
  });
});
