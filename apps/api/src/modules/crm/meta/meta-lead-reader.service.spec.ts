import { encryptSecret, getSmtpCredentialsKey } from '../../../common/crypto/secret-cipher';
import { MetaGraphError } from '../../whatsapp-business/meta-graph.client';
import { MetaLeadReader } from './meta-lead-reader.service';

describe('asking Meta for a lead', () => {
  const before = process.env.APP_SECRET;
  beforeAll(() => void (process.env.APP_SECRET = 'a-secret-only-for-this-test'));
  afterAll(() => void (before === undefined ? delete process.env.APP_SECRET : (process.env.APP_SECRET = before)));

  it('keeps the lead waiting when the answer holds no fields, as one cut off on the way does', async () => {
    const written: object[] = [];
    const prisma = {
      crmSubmission: {
        findUniqueOrThrow: async () => ({ id: 's1', companyId: 'c1', formId: 'f1', externalId: '1', data: { unread: true, metaPage: 'p1' } }),
        updateMany: async (change: object) => void written.push(change),
      },
      crmMetaPage: { findFirst: async () => ({ id: 'm1', pageId: 'p1', accessToken: encryptSecret('t', getSmtpCredentialsKey()), lastError: null }), updateMany: async () => undefined },
      crmForm: { findFirstOrThrow: async () => ({ campaign: null }) },
    };
    const reader = new MetaLeadReader(prisma as never, { getLead: async () => ({}) } as never);
    await expect(reader.read('s1')).rejects.toThrow(MetaGraphError);
    expect(written).toEqual([]);
  });
});
