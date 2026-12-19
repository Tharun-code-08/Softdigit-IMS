import { BadRequestException, ConflictException } from '@nestjs/common';
import { WHATSAPP_DOCUMENT_KIND_KEYS } from './whatsapp-business.constants';
import { WhatsAppSenderAdminService } from './whatsapp-sender-admin.service';

const COMPANY = '11111111-1111-4111-8111-111111111111';
const PLATFORM = '9000009';

function setup(status: string) {
  const rows = WHATSAPP_DOCUMENT_KIND_KEYS.map((kind) => ({ kind, status: kind === 'invoice' ? status : 'APPROVED', rejectedReason: null }));
  const account = {
    phoneNumberId: PLATFORM,
    businessAccountId: '8000008',
    verifiedName: 'SoftDigit',
    displayPhone: '+91 90255 60686',
    ownerCompanyId: null,
    accessToken: () => 'platform-token',
  };
  const prisma = {
    company: { findUnique: jest.fn().mockResolvedValue({ id: COMPANY }) },
    channelAccount: { findFirst: jest.fn().mockResolvedValue(null) },
    whatsAppMessageTemplate: { findMany: jest.fn().mockResolvedValue(rows) },
    whatsAppDocumentSettings: { findUnique: jest.fn().mockResolvedValue(null), upsert: jest.fn().mockResolvedValue({}) },
  };
  const business = {
    platformSender: jest.fn().mockReturnValue(account),
    sharedSenderIds: jest.fn().mockReturnValue([]),
    senderAccount: jest.fn().mockResolvedValue(null),
    senderFor: jest.fn().mockResolvedValue(account),
    named: jest.fn().mockResolvedValue({ verifiedName: 'SoftDigit', displayPhone: '+91 90255 60686' }),
  };
  const templates = { ensure: jest.fn().mockResolvedValue({}) };
  return { service: new WhatsAppSenderAdminService(prisma as never, business as never, templates as never), prisma, templates };
}

describe('choosing a workspace’s WhatsApp sender', () => {
  it('moves the workspace once every document template is approved', async () => {
    const { service, prisma, templates } = setup('APPROVED');
    const { before, view } = await service.choose(COMPANY, PLATFORM);
    expect(before).toBeNull();
    expect(view.options).toMatchObject([{ source: 'PLATFORM', phoneNumberId: PLATFORM, ready: true }]);
    expect(templates.ensure).toHaveBeenCalledTimes(WHATSAPP_DOCUMENT_KIND_KEYS.length);
    expect(prisma.whatsAppDocumentSettings.upsert).toHaveBeenCalledWith(expect.objectContaining({ update: { senderPhoneNumberId: PLATFORM } }));
  });

  it('refuses while Meta has not approved one, naming it', async () => {
    const { service, prisma } = setup('PENDING');
    await expect(service.choose(COMPANY, PLATFORM)).rejects.toThrow(/Sales invoices \(pending\)/);
    await expect(service.choose(COMPANY, PLATFORM)).rejects.toBeInstanceOf(ConflictException);
    expect(prisma.whatsAppDocumentSettings.upsert).not.toHaveBeenCalled();
  });

  it('refuses an account the workspace may not use, and always allows automatic', async () => {
    const { service, prisma, templates } = setup('PENDING');
    await expect(service.choose(COMPANY, '1234567')).rejects.toBeInstanceOf(BadRequestException);
    await service.choose(COMPANY, null);
    expect(templates.ensure).not.toHaveBeenCalled();
    expect(prisma.whatsAppDocumentSettings.upsert).toHaveBeenCalledWith(expect.objectContaining({ update: { senderPhoneNumberId: null } }));
  });
});
