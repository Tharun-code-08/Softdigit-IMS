import { BadRequestException } from '@nestjs/common';
import { Type } from 'class-transformer';
import { IsArray, IsString, Min, ValidateNested } from 'class-validator';
import { RequestContextStore } from '../context/request-context';
import { RequestValidationPipe } from './request-validation.pipe';

class LineDto {
  @Type(() => Number)
  @Min(1)
  quantity!: number;
}

class BodyDto {
  @IsString()
  name!: string;

  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => LineDto)
  items!: LineDto[];
}

async function refusal(client: string | null) {
  const pipe = new RequestValidationPipe();
  const error = await RequestContextStore.run({ requestId: 'r', client }, () =>
    pipe.transform({ items: [{ quantity: 0 }], extra: 1 }, { type: 'body', metatype: BodyDto }).then(
      () => null,
      (thrown: unknown) => thrown,
    ),
  );
  expect(error).toBeInstanceOf(BadRequestException);
  return (error as BadRequestException).getResponse() as { message: string[]; error: string; statusCode: number; details?: { path: string; message: string }[] };
}

describe('the request validation pipe', () => {
  it('names each wrong field for a phone app, beside the message as it always was', async () => {
    const [phone, web] = [await refusal('mobile-app'), await refusal(null)];
    expect(phone.details?.map((d) => d.path).sort()).toEqual(['extra', 'items.0.quantity', 'name']);
    expect(phone.details?.find((d) => d.path === 'items.0.quantity')?.message).toContain('quantity must not be less than 1');
    expect({ message: phone.message, error: phone.error, statusCode: phone.statusCode }).toEqual(web);
    expect(web.message).toContain('items.0.quantity must not be less than 1');
  });

  it('adds nothing for other clients', async () => {
    for (const client of [null, 'hr-app']) expect(await refusal(client)).not.toHaveProperty('details');
  });
});
