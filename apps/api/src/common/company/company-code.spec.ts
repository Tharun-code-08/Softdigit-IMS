import { uniqueCompanyCode } from './company-code';

describe('uniqueCompanyCode', () => {
  it('is short, typeable and starts with the name', async () => {
    const code = await uniqueCompanyCode({ company: { findUnique: jest.fn().mockResolvedValue(null) } }, "Ravi's Stores");
    expect(code).toMatch(/^RAVISS[2-9A-HJ-NP-Z]{3}$/);
  });

  it('tries again when a code is taken, and falls back to ORG for a name with no letters', async () => {
    const findUnique = jest.fn().mockResolvedValueOnce({ id: 'taken' }).mockResolvedValue(null);
    const code = await uniqueCompanyCode({ company: { findUnique } }, '—');
    expect(findUnique).toHaveBeenCalledTimes(2);
    expect(code).toMatch(/^ORG.{3}$/);
  });
});
