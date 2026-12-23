import { mailTransportProblem } from '../common/mail/platform-sender';
import { envValidationSchema, secretProblem } from './env.validation';

const strong = (seed: string) => `${seed}-Qx7vR2mL9pT4wZ8kN3bF6hJ1cY5dS0aE`;
const backup = { BACKUP_ENCRYPTION_KEYS: '{"k1":"AQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQE="}', BACKUP_ENCRYPTION_ACTIVE_KEY: 'k1' };
const production = {
  NODE_ENV: 'production',
  DATABASE_URL: 'postgresql://app@db/x',
  JWT_SECRET: strong('a'),
  REFRESH_SECRET: strong('b'),
  PUBLIC_WEB_URL: 'https://app.example.com',
  MAIL_TRANSPORT: 'ses',
  MAIL_FROM: 'no-reply@example.com',
  ...backup,
};

describe('production secrets', () => {
  it('accepts distinct random secrets', () => {
    expect(secretProblem(production)).toBeNull();
    expect(envValidationSchema.validate(production).error).toBeUndefined();
  });

  it.each([
    ['JWT_SECRET', 'replace_me_with_a_random_string_of_at_least_32_chars'],
    ['REFRESH_SECRET', 'replace_me_with_a_DIFFERENT_random_string_at_least_32_chars'],
    ['JWT_SECRET', 'ci_jwt_secret_must_be_at_least_32_characters_long'],
    ['COOKIE_SECRET', 'ci_cookie_secret_must_be_at_least_32_chars'],
    ['JWT_SECRET', 'x'.repeat(40)],
  ])('refuses the published %s %s', (name, value) => {
    const env = { ...production, [name]: value };
    expect(secretProblem(env)).toMatch(new RegExp(name));
    expect(envValidationSchema.validate(env).error?.message).toMatch(/placeholder/);
  });

  it('refuses the same value for access and refresh tokens', () => {
    expect(secretProblem({ ...production, REFRESH_SECRET: production.JWT_SECRET })).toMatch(/must be different/);
  });

  it('refuses mail that would never be sent: the capture sink, or no provider at all', () => {
    expect(mailTransportProblem({ ...production, MAIL_TRANSPORT: 'json' })).toMatch(/only captures mail/);
    expect(envValidationSchema.validate({ ...production, MAIL_TRANSPORT: 'json' }).error?.message).toMatch(/only captures mail/);
    const { MAIL_TRANSPORT: _transport, ...none } = production;
    expect(mailTransportProblem(none)).toMatch(/No mail provider/);
    expect(mailTransportProblem({ ...none, MAIL_TRANSPORT: 'smtp' })).toMatch(/No mail provider/);
    expect(envValidationSchema.validate(none).error?.message).toMatch(/No mail provider/);
  });

  it('accepts the Amazon SES API, or an SMTP host', () => {
    expect(mailTransportProblem(production)).toBeNull();
    expect(mailTransportProblem({ NODE_ENV: 'production', SMTP_HOST: 'smtp.zoho.in' })).toBeNull();
    expect(mailTransportProblem({ NODE_ENV: 'production', MAIL_TRANSPORT: 'smtp', SMTP_HOST: 'smtp.zoho.in' })).toBeNull();
  });

  it('lets tests and development capture or skip mail', () => {
    expect(mailTransportProblem({ NODE_ENV: 'test', MAIL_TRANSPORT: 'json' })).toBeNull();
    expect(mailTransportProblem({ NODE_ENV: 'development' })).toBeNull();
    expect(mailTransportProblem({})).toBeNull();
  });

  it('leaves development and test alone', () => {
    expect(secretProblem({ ...production, NODE_ENV: 'development', JWT_SECRET: 'replace_me_with_a_random_string_of_at_least_32_chars' })).toBeNull();
    expect(secretProblem({ ...production, NODE_ENV: 'test', REFRESH_SECRET: production.JWT_SECRET })).toBeNull();
  });
});

describe('the oldest HR app that is served', () => {
  const read = (HR_APP_MIN_VERSION?: string) => envValidationSchema.validate({ ...production, HR_APP_MIN_VERSION });

  it('is a version like 1.2.0, or not set', () => {
    expect(read('1.2.0').error).toBeUndefined();
    for (const none of [undefined, '']) expect(read(none).error).toBeUndefined();
    for (const wrong of ['1.2', 'v1.2.0', '1.2.0-beta', 'latest']) expect(read(wrong).error?.message).toMatch(/HR_APP_MIN_VERSION/);
  });
});
