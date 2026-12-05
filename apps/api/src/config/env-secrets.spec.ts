import { envValidationSchema, secretProblem } from './env.validation';

const strong = (seed: string) => `${seed}-Qx7vR2mL9pT4wZ8kN3bF6hJ1cY5dS0aE`;
const backup = { BACKUP_ENCRYPTION_KEYS: '{"k1":"AQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQE="}', BACKUP_ENCRYPTION_ACTIVE_KEY: 'k1' };
const production = {
  NODE_ENV: 'production',
  DATABASE_URL: 'postgresql://app@db/x',
  JWT_SECRET: strong('a'),
  REFRESH_SECRET: strong('b'),
  PUBLIC_WEB_URL: 'https://app.example.com',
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

  it('leaves development and test alone', () => {
    expect(secretProblem({ ...production, NODE_ENV: 'development', JWT_SECRET: 'replace_me_with_a_random_string_of_at_least_32_chars' })).toBeNull();
    expect(secretProblem({ ...production, NODE_ENV: 'test', REFRESH_SECRET: production.JWT_SECRET })).toBeNull();
  });
});
