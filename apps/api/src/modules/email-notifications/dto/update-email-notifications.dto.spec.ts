import 'reflect-metadata';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { PreviewEmailTemplateDto, UpdateEmailNotificationsDto } from './update-email-notifications.dto';

const WHITELIST = { whitelist: true, forbidNonWhitelisted: true };

function messages(errors: Awaited<ReturnType<typeof validate>>): string[] {
  const out: string[] = [];
  const walk = (list: typeof errors) => {
    for (const error of list) {
      out.push(...Object.values(error.constraints ?? {}));
      walk(error.children ?? []);
    }
  };
  walk(errors);
  return out;
}

describe('UpdateEmailNotificationsDto bodyHtml length', () => {
  it('accepts a body of exactly 100,000 characters', async () => {
    const dto = plainToInstance(UpdateEmailNotificationsDto, {
      templates: { invoice_created: { enabled: true, bodyHtml: 'a'.repeat(100_000) } },
    });
    expect(await validate(dto, WHITELIST)).toHaveLength(0);
  });

  it('rejects a body over 100,000 characters with a clear message', async () => {
    const dto = plainToInstance(UpdateEmailNotificationsDto, {
      templates: { invoice_created: { enabled: true, bodyHtml: 'a'.repeat(100_001) } },
    });
    const errors = await validate(dto, WHITELIST);
    expect(messages(errors)).toContain('bodyHtml must be at most 100,000 characters');
  });

  it('validates every known template id', async () => {
    const dto = plainToInstance(UpdateEmailNotificationsDto, {
      templates: { goods_receipt_posted: { enabled: true, bodyHtml: 'a'.repeat(100_001) } },
    });
    expect(messages(await validate(dto, WHITELIST))).toContain('bodyHtml must be at most 100,000 characters');
  });

  it('rejects unknown template ids', async () => {
    const dto = plainToInstance(UpdateEmailNotificationsDto, {
      templates: { not_a_template: { enabled: true, bodyHtml: '<p>x</p>' } },
    });
    expect((await validate(dto, WHITELIST)).length).toBeGreaterThan(0);
  });

  it('rejects an over-long body in the preview payload', async () => {
    const dto = plainToInstance(PreviewEmailTemplateDto, {
      templateId: 'invoice_created',
      template: { enabled: true, bodyHtml: 'a'.repeat(100_001) },
    });
    expect(messages(await validate(dto, WHITELIST))).toContain('bodyHtml must be at most 100,000 characters');
  });
});
