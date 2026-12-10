import { ConversationService, type InboundFile } from './conversation.service';
import { MediaError } from '../channels/whatsapp/whatsapp.adapter';
import { REPLIES } from '../ai/ai-orchestrator.service';

const link = { id: 'link-1', companyId: 'c1', userId: 'u1' };
const conversation = { id: 'conv-wa' };
const user = { id: 'u1', companyId: 'c1', permissions: [] };
const jpeg = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff]), Buffer.alloc(16)]);

function harness() {
  const links = { buildRequestUser: jest.fn().mockResolvedValue(user), touchLastSeen: jest.fn().mockResolvedValue(undefined) };
  const orchestrator = { respond: jest.fn().mockResolvedValue('A bill from Acme. I drafted the goods receipt — approve it below.') };
  const tasks = { findPending: jest.fn().mockResolvedValue({ taskNumber: 44 }) };
  const adapter = { downloadMedia: jest.fn().mockResolvedValue({ buffer: jpeg, mimeType: 'image/jpeg' }) };
  const files = {
    receive: jest.fn().mockResolvedValue({ status: 'checking', reply: 'Checking', importId: 'imp-1' }),
    progress: jest.fn().mockResolvedValue({ status: 'draft', reply: 'Add 2 suppliers from vendors.xlsx.', importId: 'imp-1', draft: { taskNumber: 45 }, link: '/imports/imp-1' }),
  };
  const service = new ConversationService(
    {} as never, links as never, {} as never, orchestrator as never, tasks as never, {} as never, {} as never, {} as never, {} as never, adapter as never, files as never, {} as never,
  );
  const reply = (inbound: Partial<InboundFile>) =>
    (service as unknown as { fileReply: (...a: unknown[]) => Promise<{ body: string; buttons?: { id: string }[] }> }).fileReply(
      link, conversation, { waMessageId: 'wamid.1', from: '919800000001', kind: 'document', mediaId: 'M1', mimeType: '', ...inbound }, 'msg-1',
    );
  return { service, links, orchestrator, tasks, adapter, files, reply };
}

describe('ConversationService: files on WhatsApp (AI-5)', () => {
  it('imports a spreadsheet into this WhatsApp conversation and replies with buttons for that draft', async () => {
    const h = harness();
    h.adapter.downloadMedia.mockResolvedValue({ buffer: Buffer.from('a,b'), mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
    const out = await h.reply({ mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', filename: 'vendors.xlsx', caption: 'these are suppliers' });
    expect(h.files.receive).toHaveBeenCalledWith(user, expect.objectContaining({ originalname: 'vendors.xlsx' }), 'these are suppliers', expect.stringMatching(/^wa-[0-9a-f]{48}$/), 'conv-wa');
    expect(h.files.progress).toHaveBeenCalledWith(user, 'imp-1', 'conv-wa');
    expect(out.body).toContain('Add 2 suppliers from vendors.xlsx.');
    expect(out.buttons?.map((b) => b.id)).toEqual(['approve #45', 'cancel #45']);
  });

  it('reads a photo with the document reader and offers the draft it made', async () => {
    const h = harness();
    const out = await h.reply({ kind: 'image', mimeType: 'image/jpeg', caption: 'receive this' });
    expect(h.orchestrator.respond).toHaveBeenCalledWith(link, conversation, 'receive this', 'msg-1', undefined, [expect.objectContaining({ kind: 'image', mediaType: 'image/jpeg', name: 'photo.jpg' })]);
    expect(out.buttons?.map((b) => b.id)).toEqual(['approve #44', 'cancel #44']);
    // No words: the reader is asked to read it.
    await h.reply({ kind: 'image', mimeType: 'image/jpeg' });
    expect(h.orchestrator.respond.mock.calls[1][2]).toMatch(/^Read this document/);
  });

  it('answers plainly for unsupported, oversized or undownloadable files, and when reading is off', async () => {
    const h = harness();
    expect((await h.reply({ mimeType: 'application/zip', filename: 'x.zip' })).body).toContain('I can read Excel or CSV files');
    expect(h.adapter.downloadMedia).not.toHaveBeenCalled();
    h.adapter.downloadMedia.mockRejectedValueOnce(new MediaError('too_large', 'big'));
    expect((await h.reply({ kind: 'image', mimeType: 'image/png' })).body).toContain('Photos can be up to 5 MB');
    h.adapter.downloadMedia.mockRejectedValueOnce(new Error('network'));
    expect((await h.reply({ kind: 'image', mimeType: 'image/png' })).body).toContain('send it again');
    // A PNG label on JPEG-less bytes is refused before the AI sees it.
    h.adapter.downloadMedia.mockResolvedValueOnce({ buffer: Buffer.from('not an image'), mimeType: 'image/png' });
    expect((await h.reply({ kind: 'image', mimeType: 'image/png' })).body).toContain('not the photo or PDF');
    h.orchestrator.respond.mockResolvedValueOnce(REPLIES.visionNotConfigured);
    h.tasks.findPending.mockResolvedValueOnce(null);
    expect(await h.reply({ kind: 'image', mimeType: 'image/jpeg' })).toEqual({ body: REPLIES.visionNotConfigured });
  });

  it('asks an inactive account to contact the administrator', async () => {
    const h = harness();
    h.links.buildRequestUser.mockResolvedValue(null);
    expect(await h.reply({ kind: 'image', mimeType: 'image/jpeg' })).toEqual({ body: REPLIES.accountInactive });
  });
});
