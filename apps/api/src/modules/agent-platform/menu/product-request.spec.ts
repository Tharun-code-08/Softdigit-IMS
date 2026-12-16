import { parseEditProductRequest } from './product-request';

describe('parseEditProductRequest', () => {
  it.each([
    ['edit product basmati rice', 'basmati rice'],
    ['Edit product RICE0012', 'RICE0012'],
    ['update product Parle-G 100g', 'Parle-G 100g'],
    ['please change the product sugar 50kg', 'sugar 50kg'],
    ['modify item   tata   salt', 'tata salt'],
    ['edit product basmati rice.', 'basmati rice'],
  ])('%s -> %s', (text, query) => {
    expect(parseEditProductRequest(text)).toEqual({ query });
  });

  it.each([
    [''],
    ['edit'],
    ['edit product'],
    ['edit #12'],
    ['change the price of sugar to 50'],
    ['update stock of sugar'],
    ['edit 3 qty 20'],
    ['add product rice'],
    ['product basmati'],
    ['edit product x'],
    [`edit product ${'a'.repeat(80)}`],
  ])('leaves %j to the assistant or the draft handling', (text) => {
    expect(parseEditProductRequest(text)).toBeNull();
  });
});
