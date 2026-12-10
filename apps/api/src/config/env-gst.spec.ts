import { gstinCheckChar } from '../common/utils/gstin';
import { envValidationSchema, gstConfigProblem } from './env.validation';

/** A well-formed GSTIN for state 29 (Karnataka), with the real check character. */
const first14 = '29ABCDE1234F1Z';
const strong = (seed: string) => `${seed}-Qx7vR2mL9pT4wZ8kN3bF6hJ1cY5dS0aE`;
const baseEnv = {
  NODE_ENV: 'production',
  DATABASE_URL: 'postgresql://app@db/x',
  JWT_SECRET: strong('a'),
  REFRESH_SECRET: strong('b'),
  PUBLIC_WEB_URL: 'https://app.example.com',
  MAIL_TRANSPORT: 'ses',
  MAIL_FROM: 'no-reply@example.com',
  BACKUP_ENCRYPTION_KEYS: '{"k1":"AQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQE="}',
  BACKUP_ENCRYPTION_ACTIVE_KEY: 'k1',
};
const GSTIN = `${first14}${gstinCheckChar(first14)}`;

describe('GST settings', () => {
  it('allow no GST without any seller details', () => {
    expect(gstConfigProblem({})).toBeNull();
    expect(gstConfigProblem({ SUBSCRIPTION_GST_PERCENT: 0 })).toBeNull();
  });

  it('refuse a rate above 0 without our GSTIN and state', () => {
    expect(gstConfigProblem({ SUBSCRIPTION_GST_PERCENT: 18 })).toMatch(/PLATFORM_GSTIN and PLATFORM_STATE_CODE/);
    expect(gstConfigProblem({ SUBSCRIPTION_GST_PERCENT: 18, PLATFORM_GSTIN: GSTIN })).toMatch(/PLATFORM_STATE_CODE/);
    expect(gstConfigProblem({ SUBSCRIPTION_GST_PERCENT: 18, PLATFORM_STATE_CODE: '29' })).toMatch(/PLATFORM_GSTIN/);
  });

  it('accept a rate with a valid GSTIN and the state it names', () => {
    expect(gstConfigProblem({ SUBSCRIPTION_GST_PERCENT: 18, PLATFORM_GSTIN: GSTIN, PLATFORM_STATE_CODE: '29' })).toBeNull();
  });

  it('refuse a mistyped GSTIN, an unknown state and a state that does not match the GSTIN', () => {
    expect(gstConfigProblem({ PLATFORM_GSTIN: `${first14}0` })).toMatch(/not a valid GSTIN/);
    expect(gstConfigProblem({ PLATFORM_STATE_CODE: '00' })).toMatch(/not a GST state code/);
    expect(gstConfigProblem({ PLATFORM_GSTIN: GSTIN, PLATFORM_STATE_CODE: '27' })).toMatch(/does not match/);
  });

  it('is part of the environment schema, with 0% and the legacy invoice numbers by default', () => {
    expect(envValidationSchema.validate({ ...baseEnv, SUBSCRIPTION_GST_PERCENT: '18' }).error?.message).toMatch(/PLATFORM_GSTIN/);
    const ok = envValidationSchema.validate(baseEnv);
    expect(ok.error).toBeUndefined();
    expect(ok.value.SUBSCRIPTION_GST_PERCENT).toBe(0);
    expect(ok.value.SUBSCRIPTION_INVOICE_NUMBERING).toBe('legacy');
    const withGst = envValidationSchema.validate({ ...baseEnv, SUBSCRIPTION_GST_PERCENT: '18', PLATFORM_GSTIN: GSTIN, PLATFORM_STATE_CODE: '29' });
    expect(withGst.error).toBeUndefined();
    expect(withGst.value.SUBSCRIPTION_GST_PERCENT).toBe(18);
  });
});
