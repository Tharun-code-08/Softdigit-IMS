import { parseFlowResponse } from './flow-response';

describe('parseFlowResponse', () => {
  it('reads the token and the values', () => {
    expect(parseFlowResponse(JSON.stringify({ flow_token: 'tok', name: 'Rice', selling_price: '450' }))).toEqual({ token: 'tok', answer: { name: 'Rice', selling_price: '450' } });
  });

  it('keeps the token out of the answer', () => {
    expect(parseFlowResponse('{"flow_token":"t","a":1}')!.answer).not.toHaveProperty('flow_token');
  });

  it.each([
    [undefined],
    [null],
    [42],
    [''],
    ['not json'],
    ['[1,2,3]'],
    ['"a string"'],
    ['{"name":"no token"}'],
    ['{"flow_token":""}'],
    ['{"flow_token":123}'],
    [`{"flow_token":"t","x":"${'a'.repeat(60_000)}"}`],
  ])('is null for %s', (input) => {
    expect(parseFlowResponse(input)).toBeNull();
  });
});
