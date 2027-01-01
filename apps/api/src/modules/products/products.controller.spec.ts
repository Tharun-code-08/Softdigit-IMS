import { ConfigService } from '@nestjs/config';
import { signStepUpPass, StepUpRequiredException } from '../../common/auth/step-up';
import type { RequestUser } from '../../common/types/request-user';
import type { UpdateProductDto } from './dto/update-product.dto';
import { ProductsController } from './products.controller';

describe('changing a product', () => {
  const config = new ConfigService({ JWT_SECRET: 'unit-test-secret-of-32-characters!' });
  const web = { id: 'user-1' } as RequestUser;
  const phone = { id: 'user-1', appDeviceId: 'phone-1' } as RequestUser;
  const pass = { 'x-step-up': signStepUpPass(config, 'user-1', 'phone-1').token };

  const setup = () => {
    const products = { update: jest.fn(async () => 'saved') };
    const controller = new ProductsController(products as never, {} as never, config);
    const change = async (user: RequestUser, dto: UpdateProductDto, headers: Record<string, unknown> = {}) => controller.update(user, 'prod-1', dto, { headers });
    return { products, change };
  };

  it.each<[string, UpdateProductDto]>([
    ['the selling price', { sellingPrice: 10 }],
    ['the purchase price', { purchasePrice: 0 }],
    ['the MRP', { mrp: 12 }],
    ['no MRP any more', { description: 'Pen', mrp: null }],
  ])('a phone confirms it is you for %s', async (_what, dto) => {
    const { products, change } = setup();
    await expect(change(phone, dto)).rejects.toBeInstanceOf(StepUpRequiredException);
    expect(products.update).not.toHaveBeenCalled();
    expect(await change(phone, dto, pass)).toBe('saved');
  });

  it('and for nothing else; the website is never asked', async () => {
    const { change } = setup();
    expect(await change(phone, { description: 'Blue pen', gstRate: 5, isActive: false })).toBe('saved');
    expect(await change(web, { sellingPrice: 10, purchasePrice: 5, mrp: 12 })).toBe('saved');
  });
});
