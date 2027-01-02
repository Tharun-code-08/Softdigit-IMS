import { VoiceNoteService } from './voice-note.service';

const LINK = { id: 'link1', userId: 'u1', companyId: 'c1', status: 'ACTIVE' };

function harness(opts: { available?: boolean; room?: boolean; text?: string; seconds?: number; seen?: boolean; fail?: boolean; speaks?: boolean; refused?: string } = {}) {
  const speech = {
    available: () => opts.available ?? true,
    model: () => 'whisper-1',
    providerName: () => 'speech-to-text',
    maxSeconds: () => 120,
    costMicros: (s: number) => Math.ceil((s / 60) * 6000),
    transcribe: jest.fn(async () => {
      if (opts.fail) throw new Error('down');
      return { text: opts.text ?? 'quotation for Ravi, 10 Parle-G at 9 rupees', seconds: opts.seconds ?? 6 };
    }),
  };
  const prisma = {
    message: { findUnique: jest.fn().mockResolvedValueOnce(opts.seen ? { id: 'm' } : null).mockResolvedValue({ conversationId: 'conv1', createdAt: new Date('2026-12-12T10:00:00Z') }) },
    userChannelLink: { findUnique: jest.fn(async () => LINK) },
    conversation: { findFirst: jest.fn(async () => ({ id: 'conv1' })) },
  };
  const adapter = { downloadMedia: jest.fn(async () => ({ buffer: Buffer.from('ogg') })), markRead: jest.fn(async () => undefined), sendText: jest.fn() };
  const conversations = { handleInboundText: jest.fn(async () => undefined), handleInboundMedia: jest.fn(async () => undefined), queueOutbound: jest.fn(async (_c: unknown, _to: string, _body: string) => undefined) };
  const usage = { record: jest.fn(async () => 'row') };
  const allowance = { hasRoom: jest.fn(async () => opts.room ?? true) };
  const voiceReply = { available: () => opts.speaks ?? false, speakReplyTo: jest.fn(async () => true) };
  const guardrails = { gate: jest.fn(async () => (opts.refused ? { allowed: false, reason: opts.refused } : { allowed: true })) };
  const service = new VoiceNoteService(prisma as never, speech as never, adapter as never, conversations as never, usage as never, allowance as never, guardrails as never, voiceReply as never);
  return { service, speech, prisma, adapter, conversations, usage, voiceReply };
}

const NOTE = { waMessageId: 'wamid.1', from: '919800000000', mediaId: 'media1', mimeType: 'audio/ogg; codecs=opus' };

describe('VoiceNoteService', () => {
  it('hears the note, answers it as typed text, says back what it heard, and charges the allowance', async () => {
    const h = harness();
    await h.service.handle(NOTE);
    expect(h.adapter.downloadMedia).toHaveBeenCalledWith('media1', expect.any(Number));
    expect(h.conversations.handleInboundText).toHaveBeenCalledWith({ waMessageId: 'wamid.1', from: NOTE.from, text: 'quotation for Ravi, 10 Parle-G at 9 rupees' });
    expect(h.conversations.queueOutbound).toHaveBeenCalledWith({ id: 'conv1' }, NOTE.from, '🎤 I heard: “quotation for Ravi, 10 Parle-G at 9 rupees”');
    expect(h.usage.record).toHaveBeenCalledWith(expect.objectContaining({ companyId: 'c1', userId: 'u1', model: 'whisper-1', purpose: 'WHATSAPP', costMicros: 600 }));
    // It counts as before: only a question in the app is a turn of its own beside its sound.
    expect((h.usage.record.mock.calls as unknown[][])[0]![0]).not.toHaveProperty('round');
  });

  it('keeps today’s "please type" reply when no speech service is set up', async () => {
    const h = harness({ available: false });
    await h.service.handle(NOTE);
    expect(h.conversations.handleInboundMedia).toHaveBeenCalledWith(expect.objectContaining({ mediaType: 'audio' }));
    expect(h.speech.transcribe).not.toHaveBeenCalled();
  });

  it('never hears a re-delivered note twice', async () => {
    const h = harness({ seen: true });
    await h.service.handle(NOTE);
    expect(h.speech.transcribe).not.toHaveBeenCalled();
    expect(h.usage.record).not.toHaveBeenCalled();
  });

  it('asks to type when the allowance is used up, without hearing it', async () => {
    const h = harness({ room: false });
    await h.service.handle(NOTE);
    expect(h.speech.transcribe).not.toHaveBeenCalled();
    expect(h.conversations.queueOutbound.mock.calls[0]![2]).toContain('allowance');
  });

  it('does not listen to, charge or speak back a note when AI is switched off for the workspace', async () => {
    const h = harness({ refused: 'tenant_paused', speaks: true });
    await h.service.handle(NOTE);
    expect(h.adapter.downloadMedia).not.toHaveBeenCalled();
    expect(h.speech.transcribe).not.toHaveBeenCalled();
    expect(h.usage.record).not.toHaveBeenCalled();
    expect(h.voiceReply.speakReplyTo).not.toHaveBeenCalled();
    expect(h.conversations.queueOutbound.mock.calls[0]![2]).toContain('turned off for your workspace');
  });

  it('never approves a draft from a spoken "approve": the buttons are asked for', async () => {
    const h = harness({ text: 'Approve.' });
    await h.service.handle(NOTE);
    expect(h.conversations.handleInboundText).not.toHaveBeenCalled();
    expect(h.conversations.queueOutbound.mock.calls[0]![2]).toContain('tap its button');
  });

  it('says so when the service fails or hears nothing, and does not charge a failure', async () => {
    const failed = harness({ fail: true });
    await failed.service.handle(NOTE);
    expect(failed.usage.record).not.toHaveBeenCalled();
    expect(failed.conversations.queueOutbound.mock.calls[0]![2]).toContain('couldn’t listen');
    const silent = harness({ text: '  ' });
    await silent.service.handle(NOTE);
    expect(silent.conversations.handleInboundText).not.toHaveBeenCalled();
    expect(silent.conversations.queueOutbound.mock.calls[0]![2]).toContain('couldn’t make out');
  });

  it('answers a voice note with a voice message too, when voice replies are on', async () => {
    const off = harness();
    await off.service.handle(NOTE);
    expect(off.voiceReply.speakReplyTo).not.toHaveBeenCalled();
    const on = harness({ speaks: true });
    await on.service.handle(NOTE);
    expect(on.voiceReply.speakReplyTo).toHaveBeenCalledWith({ companyId: 'c1', userId: 'u1', conversationId: 'conv1', after: new Date('2026-12-12T10:00:00Z'), to: NOTE.from });
  });
});
