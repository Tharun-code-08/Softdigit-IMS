import { clarifyLine } from './clarify';

describe('clarifyLine', () => {
  it('drops the part meant for the model', () => {
    expect(clarifyLine({ clarify: 'No product matches "rice". Ask the user for the exact product name or code.' })).toBe('No product matches "rice". Check the spelling, or type its product code.');
    expect(clarifyLine({ clarify: 'Source and destination warehouses must be different shops. Ask the user which two warehouses to transfer between.' })).toBe('Source and destination warehouses must be different shops.');
  });

  it('names the candidates, at most five, so the person can type the exact one', () => {
    const candidates = Array.from({ length: 7 }, (_, i) => ({ id: `p${i}`, productCode: `R${i}`, description: `Rice ${i}kg` }));
    const line = clarifyLine({ clarify: 'Multiple products match "rice". Ask the user which one they mean.', candidates });
    expect(line).toBe('Multiple products match "rice". Type the exact name or code: R0 Rice 0kg; R1 Rice 1kg; R2 Rice 2kg; R3 Rice 3kg; R4 Rice 4kg.');
  });

  it('leaves a plain question as it is, with a candidate that has only a name', () => {
    expect(clarifyLine({ clarify: 'Which warehouse?' })).toBe('Which warehouse?');
    expect(clarifyLine({ clarify: 'Which one?', candidates: [{ id: '1', name: 'Main' }, {}] })).toBe('Which one? Type the exact name or code: Main.');
  });
});
