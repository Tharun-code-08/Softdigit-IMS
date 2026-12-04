import { plainToInstance } from 'class-transformer';
import { validateSync } from 'class-validator';
import { GroupReportQueryDto, LinkGroupPartyDto } from './company-group.dto';

const query = (raw: Record<string, unknown>) => plainToInstance(GroupReportQueryDto, raw, { enableImplicitConversion: true });

describe('group report query', () => {
  it('reads eliminate=false as false, even with implicit conversion on', () => {
    expect(query({ eliminate: 'false' }).eliminate).toBe(false);
    expect(query({ eliminate: '0' }).eliminate).toBe(false);
    expect(query({ eliminate: 'true' }).eliminate).toBe(true);
    expect(query({}).eliminate).toBeUndefined();
  });

  it('refuses anything else', () => {
    expect(validateSync(query({ eliminate: 'maybe' }))).toHaveLength(1);
  });
});

describe('group party link', () => {
  const link = (raw: Record<string, unknown>) => validateSync(plainToInstance(LinkGroupPartyDto, raw));
  const party = { partyType: 'CUSTOMER', partyId: '7c9e6679-7425-40de-944b-e07fc1f90ae7' };

  it('takes a company id, or null to unlink', () => {
    expect(link({ ...party, groupCompanyId: '9b2f6e1a-0d4c-4e8a-9a51-3c1f2b7d8e90' })).toHaveLength(0);
    expect(link({ ...party, groupCompanyId: null })).toHaveLength(0);
  });

  it('refuses a missing or malformed company and an unknown party kind', () => {
    expect(link({ ...party })).toHaveLength(1);
    expect(link({ ...party, groupCompanyId: 'not-a-uuid' })).toHaveLength(1);
    expect(link({ ...party, partyType: 'EMPLOYEE', groupCompanyId: null })).toHaveLength(1);
  });
});
