import type { ConfigService } from '@nestjs/config';
import type { MailService } from '../../common/mail/mail.service';
import type { RequestUser } from '../../common/types/request-user';
import type { PrismaService } from '../../prisma/prisma.service';
import type { UpdateEmailNotificationsDto } from './dto/update-email-notifications.dto';
import { EmailNotificationsService } from './email-notifications.service';

describe('EmailNotificationsService template HTML sanitising', () => {
  const user = { id: 'u1', companyId: 'c1' } as RequestUser;

  function build() {
    const upsert = jest.fn().mockResolvedValue({});
    const prisma = {
      systemSetting: { upsert, findUnique: jest.fn().mockResolvedValue(null) },
      shop: { findUnique: jest.fn().mockResolvedValue({ companyId: 'c1' }) },
    } as unknown as PrismaService;
    const mail = { isConfigured: () => true } as unknown as MailService;
    const config = { get: () => undefined } as unknown as ConfigService;
    return { service: new EmailNotificationsService(prisma, mail, config), upsert };
  }

  const dto = {
    templates: {
      invoice_created: {
        enabled: true,
        bodyHtml:
          '<p onclick="x()">Dear {{customer_name}}</p><script>alert(1)</script><a href="{{portal_url}}">Open</a><a href="javascript:alert(2)">Bad</a>',
      },
    },
  } as unknown as UpdateEmailNotificationsDto;

  const expected =
    '<p>Dear {{customer_name}}</p><a href="{{portal_url}}" rel="noopener noreferrer">Open</a><a rel="noopener noreferrer">Bad</a>';

  it('stores sanitised company defaults', async () => {
    const { service, upsert } = build();
    await service.saveCompanyDefaults(user, dto);
    const stored = upsert.mock.calls[0][0].create.value;
    expect(stored.templates.invoice_created.bodyHtml).toBe(expected);
    expect(upsert.mock.calls[0][0].update.value.templates.invoice_created.bodyHtml).toBe(expected);
  });

  it('stores sanitised shop overrides', async () => {
    const { service, upsert } = build();
    await service.saveShopOverrides(user, 's1', dto);
    expect(upsert.mock.calls[0][0].create.value.templates.invoice_created.bodyHtml).toBe(expected);
  });

  it('sanitises a legacy stored body again at render time', () => {
    const { service } = build();
    const config = service['normalizeConfig']({
      templates: { invoice_created: { enabled: true, bodyHtml: '<p>Hi</p><img src="x" onerror="alert(1)">' } },
    });
    const prepared = service.prepareTemplate(
      config,
      'invoice_created',
      { subject: 'S', text: 'T', html: '<p>Default</p>' },
      {},
    );
    expect(prepared.enabled).toBe(true);
    if (!prepared.enabled) return;
    expect(prepared.html).toContain('<p>Hi</p>');
    expect(prepared.html).not.toMatch(/onerror|alert/);
  });
});
