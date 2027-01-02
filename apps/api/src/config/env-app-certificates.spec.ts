import { envValidationSchema } from './env.validation';

const strong = (seed: string) => `${seed}-Qx7vR2mL9pT4wZ8kN3bF6hJ1cY5dS0aE`;
const baseEnv = {
  NODE_ENV: 'production', DATABASE_URL: 'postgresql://app@db/x', JWT_SECRET: strong('a'), REFRESH_SECRET: strong('b'),
  PUBLIC_WEB_URL: 'https://app.example.com', MAIL_TRANSPORT: 'ses', MAIL_FROM: 'no-reply@example.com',
  BACKUP_ENCRYPTION_KEYS: '{"k1":"AQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQE="}', BACKUP_ENCRYPTION_ACTIVE_KEY: 'k1',
};
const certificate = (byte: string) => Array.from({ length: 32 }, () => byte).join(':');
const check = (MOBILE_APP_CERTS?: string) => envValidationSchema.validate({ ...baseEnv, ...(MOBILE_APP_CERTS === undefined ? {} : { MOBILE_APP_CERTS }) });

describe('MOBILE_APP_CERTS', () => {
  it('may be left out, be empty, or hold one or several fingerprints', () => {
    for (const value of [undefined, '', certificate('AB'), `${certificate('AB')}, ${certificate('0c')}`]) expect(check(value).error).toBeUndefined();
  });

  it('with anything else the server does not start, so a wrong one is not found out by phones that say nothing', () => {
    for (const value of ['AB:CD', certificate('GG'), certificate('AB').replaceAll(':', ''), `${certificate('AB')};${certificate('0C')}`]) {
      expect(check(value).error?.message).toContain('MOBILE_APP_CERTS');
    }
  });
});
