import { CreateProductDto } from '@/modules/products/dto/create-product.dto';
import { validateAsDto } from './validate-payload';

describe('validateAsDto', () => {
  it('names the field inside a list that is wrong, not just the list', async () => {
    const payload = { productCode: 'AUTO', description: 'Rice', category: 'General', uom: 'kg', purchasePrice: 1, sellingPrice: 2, plants: [{ shopId: 'Main warehouse', openingStock: 0 }] };
    await expect(validateAsDto(CreateProductDto, payload)).rejects.toThrow('plants.0: shopId must be a UUID');
  });
});
