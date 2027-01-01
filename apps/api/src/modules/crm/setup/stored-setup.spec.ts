import { z } from 'zod';
import { crmSetupSchema, storedSetup, STARTER_SETUP } from './crm-setup.schema';

/** The parts that came after the first setups were stored: those are in the database without them. */
const LATER = Object.entries(crmSetupSchema.shape).filter(([, part]) => part instanceof z.ZodDefault).map(([part]) => part);

describe('a setup that was stored before a part came', () => {
  const first = Object.fromEntries(Object.entries(STARTER_SETUP).filter(([part]) => !LATER.includes(part)));

  it('is read with every part there is now, as the schema would fill it in', () => {
    expect(LATER).toEqual(expect.arrayContaining(['features', 'customerMoney', 'cleanup']));
    expect(storedSetup(first)).toEqual(crmSetupSchema.parse(first));
  });
});
