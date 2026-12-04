import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { SubmitClosingDto } from './store-closing.dto';

describe('SubmitClosingDto', () => {
  const errors = async (body: Record<string, unknown>) => (await validate(plainToInstance(SubmitClosingDto, body))).map((e) => e.property);

  it('takes a reason of up to 300 characters, as a shift close does', async () => {
    expect(await errors({ actualCash: 1690, varianceReason: 'x'.repeat(300) })).toEqual([]);
    expect(await errors({ actualCash: 1690, varianceReason: 'x'.repeat(301) })).toEqual(['varianceReason']);
    expect(await errors({ actualCash: 1690 })).toEqual([]);
  });
});
