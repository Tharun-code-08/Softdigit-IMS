import { ConversationService, type InboundFile } from './conversation.service';
import { MediaError } from '../channels/whatsapp/whatsapp.adapter';
import { REPLIES } from '../ai/ai-orchestrator.service';

const link = { id: 'link-1', companyId: 'c1', userId: 'u1' };
const conversation = { id: 'conv-wa' };
const user = { id: 'u1', companyId: 'c1', permissions: [] };
const jpeg = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff]), Buffer.alloc(16)]);

function harness() {
  const links = { buildRequestUser: jest.fn().mockResolvedValue(user), touchLastSeen: jest.fn().mockResolvedValue(undefined) };
  const adapter = { downloadMedia: jest.fn().mockResolvedValue({ buffer: jpeg, mimeType: 'image/jpeg' }) };
  const files = {
    receive: jest.fn().mockResolvedValue({ status: 'checking', reply: 'Checking', importId: 'imp-1' }),
    progress: jest.fn().mockResolvedValue({ status: 'draft', reply: 'Add 2 suppliers from vendors.xlsx.', importId: 'imp-1', draft: { taskNumber: 45 }, link: '/imports/imp-1' }),
  };
  const photos = { receive: jest.fn().mockResolvedValue(undefined) };
  const prisma = {
    $executeRaw: jest.fn().mockResolvedValue(0),
    $transaction: jest.fn(((arg: unknown) => (typeof arg === 'function' ? (arg as (tx: unknown) => unknown)(prisma) : Promise.all(arg as Promise<unknown>[]))) as never),
    message: { findUnique: jest.fn().mockResolvedValue(null) },
    userChannelLink: { findUnique: jest.fn().mockResolvedValue({ ...link, status: 'ACTIVE' }) },
    conversation: { findFirst: jest.fn().mockResolvedValue(conversation) },
  };
  const orchestrator = { switchedOff: jest.fn().mockResolvedValue(false) };
  const service = new ConversationService(
    prisma as never, links as never, {} as never, orchestrator as never, {} as never, {} as never, {} as never, {} as never, adapter as never, files as never, {} as never, {} as never, photos as never, {} as never,
  );
  const reply = (inbound: Partial<InboundFile>) =>
    (service as unknown as { fileReply: (...a: unknown[]) => Promise<{ body: string; buttons?: { id: string }[] }> }).fileReply(
      link, conversation, { waMessageId: 'wamid.1', from: '919800000001', kind: 'document', mediaId: 'M1', mimeType: '', ...inbound }, 'msg-1',
    );
  const arrive = (inbound: Partial<InboundFile>) =>
    service.handleInboundFile({ waMessageId: 'wamid.2', from: '919800000001', kind: 'image', mediaId: 'M2', mimeType: 'image/jpeg', ...inbound });
  return { service, links, adapter, files, photos, prisma, orchestrator, reply, arrive };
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

  it('saves a photo or a PDF for the queued reader instead of reading it in the webhook', async () => {
    const h = harness();
    await h.arrive({ kind: 'image', mimeType: 'image/jpeg; charset=binary', caption: 'make a PO' });
    await h.arrive({ kind: 'document', mimeType: 'application/pdf', filename: 'order.pdf', waMessageId: 'wamid.3' });
    expect(h.photos.receive).toHaveBeenCalledTimes(2);
    expect(h.photos.receive).toHaveBeenNthCalledWith(1, expect.objectContaining({ id: 'link-1' }), conversation, expect.objectContaining({ kind: 'image', mimeType: 'image/jpeg', mediaId: 'M2', caption: 'make a PO' }));
    expect(h.photos.receive).toHaveBeenNthCalledWith(2, expect.anything(), conversation, expect.objectContaining({ kind: 'document', mimeType: 'application/pdf', filename: 'order.pdf' }));
    expect(h.adapter.downloadMedia).not.toHaveBeenCalled();
  });

  it('ignores a photo it has already seen, and one from a number that is not linked', async () => {
    const h = harness();
    h.prisma.message.findUnique.mockResolvedValueOnce({ id: 'seen' });
    await h.arrive({});
    h.prisma.userChannelLink.findUnique.mockResolvedValueOnce(null);
    await h.arrive({ waMessageId: 'wamid.9' });
    expect(h.photos.receive).not.toHaveBeenCalled();
  });

  it('answers plainly for unsupported or oversized spreadsheets and ones it cannot download', async () => {
    const h = harness();
    expect((await h.reply({ mimeType: 'application/zip', filename: 'x.zip' })).body).toContain('I can read Excel or CSV files');
    expect(h.adapter.downloadMedia).not.toHaveBeenCalled();
    h.adapter.downloadMedia.mockRejectedValueOnce(new MediaError('too_large', 'big'));
    expect((await h.reply({ mimeType: 'text/csv', filename: 'big.csv' })).body).toContain('Split the sheet');
    h.adapter.downloadMedia.mockRejectedValueOnce(new Error('network'));
    expect((await h.reply({ mimeType: 'text/csv', filename: 'big.csv' })).body).toContain('send it again');
  });

  it('takes no photo or file while AI is switched off for the workspace', async () => {
    const h = harness();
    h.orchestrator.switchedOff.mockResolvedValue(true);
    const queued = jest.fn().mockResolvedValue(undefined);
    Object.assign(h.service, { persistInbound: jest.fn().mockResolvedValue({ id: 'msg-1' }), queueOutboundText: queued });
    await h.arrive({ kind: 'image', mimeType: 'image/jpeg' });
    await h.arrive({ kind: 'document', mimeType: 'text/csv', filename: 'a.csv', waMessageId: 'wamid.4' });
    expect(h.photos.receive).not.toHaveBeenCalled();
    expect(h.adapter.downloadMedia).not.toHaveBeenCalled();
    expect(h.files.receive).not.toHaveBeenCalled();
    expect(queued).toHaveBeenCalledWith(conversation, REPLIES.switchedOff);
  });

  it('asks an inactive account to contact the administrator', async () => {
    const h = harness();
    h.links.buildRequestUser.mockResolvedValue(null);
    expect(await h.reply({ mimeType: 'text/csv', filename: 'a.csv' })).toEqual({ body: REPLIES.accountInactive });
  });
});
