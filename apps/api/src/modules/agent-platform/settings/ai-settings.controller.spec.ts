import 'reflect-metadata';
import { PERMISSIONS_KEY } from '@/common/decorators/require-permission.decorator';
import type { RequestUser } from '@/common/types/request-user';
import { AiSettingsController } from './ai-settings.controller';

const user = { id: 'u1', companyId: 'c1' } as unknown as RequestUser;

function build() {
  const activity = { summary: jest.fn().mockResolvedValue({ days: 7, forms: [] }) };
  const controller = new AiSettingsController({} as never, {} as never, activity as never);
  return { controller, activity };
}

describe('AiSettingsController: WhatsApp activity', () => {
  it('is for administrators only: the same permission as the other AI settings', () => {
    expect(Reflect.getMetadata(PERMISSIONS_KEY, AiSettingsController.prototype.whatsappActivity)).toEqual(['api:manage']);
    expect(Reflect.getMetadata(PERMISSIONS_KEY, AiSettingsController.prototype.get)).toEqual(['api:manage']);
  });

  it('reads the caller’s own company, never one named in the request, for a week unless a valid period is asked', async () => {
    const h = build();
    await expect(h.controller.whatsappActivity(user)).resolves.toEqual({ days: 7, forms: [] });
    expect(h.activity.summary).toHaveBeenLastCalledWith('c1', 7);
    await h.controller.whatsappActivity(user, '30');
    expect(h.activity.summary).toHaveBeenLastCalledWith('c1', 30);
    await h.controller.whatsappActivity(user, '9999');
    expect(h.activity.summary).toHaveBeenLastCalledWith('c1', 7);
    await h.controller.whatsappActivity(user, 'abc');
    expect(h.activity.summary).toHaveBeenLastCalledWith('c1', 7);
  });

  it('a caller with no company gets nothing', async () => {
    const h = build();
    await expect(h.controller.whatsappActivity({ id: 'u1' } as RequestUser)).resolves.toBeNull();
    expect(h.activity.summary).not.toHaveBeenCalled();
  });
});
