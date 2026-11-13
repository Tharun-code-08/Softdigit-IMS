module.exports = {
  ...require('./jest-e2e.json'),
  testMatch: ['<rootDir>/test/tenant-usage.http-spec.ts'],
  testTimeout: 120000,
};
