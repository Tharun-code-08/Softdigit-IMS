import { GUARDS_METADATA } from '@nestjs/common/constants';
import { EMAIL_PREVIEWS } from '../../common/mail/design/previews';
import { PlatformAdminGuard } from '../platform/platform-admin.guard';
import { PlatformEmailPreviewsController } from './platform-email-previews.controller';

const admin = { id: 'u1', email: 'admin@example.com' } as never;

function setup() {
  const mail = { isConfigured: jest.fn().mockReturnValue(true), sendPlatformMail: jest.fn().mockResolvedValue({ messageId: 'm' }) };
  return { controller: new PlatformEmailPreviewsController(mail as never), mail };
}

describe('PlatformEmailPreviewsController', () => {
  it('is for platform admins only', () => {
    expect(Reflect.getMetadata(GUARDS_METADATA, PlatformEmailPreviewsController)).toEqual([PlatformAdminGuard]);
  });

  it('lists every email and renders one', () => {
    const { controller } = setup();
    expect(controller.list()).toHaveLength(EMAIL_PREVIEWS.length);
    const one = controller.get(EMAIL_PREVIEWS[0].id);
    expect(one.html).toContain('</html>');
    expect(() => controller.get('nope')).toThrow('No such email');
  });

  it('sends every email to the signed-in admin, marked as a preview and kept off the BCC copy', async () => {
    const { controller, mail } = setup();
    const result = await controller.send(admin, {});
    expect(result).toEqual({ to: 'admin@example.com', sent: EMAIL_PREVIEWS.length, failed: [] });
    const first = mail.sendPlatformMail.mock.calls[0][0];
    expect(first).toMatchObject({ to: 'admin@example.com', sensitive: true });
    expect(first.subject).toMatch(/^\[Preview\] /);
  });

  it('sends only the emails named, and not twice within two minutes', async () => {
    const { controller, mail } = setup();
    await controller.send(admin, { ids: [EMAIL_PREVIEWS[1].id] });
    expect(mail.sendPlatformMail).toHaveBeenCalledTimes(1);
    await expect(controller.send(admin, {})).rejects.toThrow('Wait two minutes');
  });

  it('refuses when platform email is not set up', async () => {
    const { controller, mail } = setup();
    mail.isConfigured.mockReturnValue(false);
    await expect(controller.send(admin, {})).rejects.toThrow('not set up');
  });
});
