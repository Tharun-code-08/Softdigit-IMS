import { GstSupplyType } from '@prisma/client';
import { computeSalesOrderLineTotals, productGstRateToLinePercents } from './sales-order-gst';
import { ALLOWED_GST_RATES, assertAllowedGstRate, componentsCharged, computeGst, computeLineGst } from './gst-engine';

const INTRA = GstSupplyType.INTRA_STATE;
const INTER = GstSupplyType.INTER_STATE;

describe('GST engine', () => {
  describe('golden: matches the sales order / invoice / POS rounding on every notified rate', () => {
    // A deterministic spread of awkward amounts: fractional prices, quantities and discounts.
    const prices = [0.01, 0.99, 1.05, 3.33, 9.99, 17.5, 99.995, 123.45, 999.99, 1234.567, 10000];
    const quantities = [1, 2, 3, 7, 0.5, 1.25, 12.345];
    const discounts = [0, 0.01, 0.5];
    for (const supply of [INTRA, INTER]) {
      for (const slab of ALLOWED_GST_RATES) {
        it(`${supply} at ${slab}%`, () => {
          let checked = 0;
          for (const unitPrice of prices) {
            for (const quantity of quantities) {
              for (const discountAmount of discounts) {
                if (discountAmount > quantity * unitPrice) continue;
                const percents = productGstRateToLinePercents(slab, supply);
                const legacy = computeSalesOrderLineTotals(
                  { quantity, unitPrice, discountAmount, cgstRate: percents.cgstPercent, sgstRate: percents.sgstPercent, igstRate: percents.igstPercent },
                  supply,
                );
                const line = computeLineGst({ quantity, unitPrice, discountAmount, gstRate: slab }, supply);
                expect([line.taxable, line.cgst, line.sgst, line.igst, line.tax, line.lineValue].map((d) => d.toFixed(2))).toEqual(
                  [legacy.taxable, legacy.cgstAmount, legacy.sgstAmount, legacy.igstAmount, legacy.taxAmount, legacy.lineValue].map((d) => d.toFixed(2)),
                );
                checked++;
              }
            }
          }
          expect(checked).toBeGreaterThan(200);
        });
      }
    }

    it('and on cess, ad valorem and per unit', () => {
      for (const supply of [INTRA, INTER]) {
        for (const [cessRate, cessPerUnit] of [[12, 0], [0, 4.17], [65, 2.5], [290, 0]]) {
          for (const unitPrice of prices) {
            const percents = productGstRateToLinePercents(28, supply);
            const legacy = computeSalesOrderLineTotals({ quantity: 3, unitPrice, cgstRate: percents.cgstPercent, sgstRate: percents.sgstPercent, igstRate: percents.igstPercent, cessRate, cessPerUnit }, supply);
            const line = computeLineGst({ quantity: 3, unitPrice, gstRate: 28, cessRate, cessPerUnit }, supply);
            expect([line.cess, line.tax, line.lineValue].map((d) => d.toFixed(2))).toEqual([legacy.cessAmount, legacy.taxAmount, legacy.lineValue].map((d) => d.toFixed(2)));
          }
        }
      }
    });
  });

  it('takes rates the slab list never allowed: 3% on gold, 0.25% on rough diamonds, 40%', () => {
    const gold = computeLineGst({ quantity: 1, unitPrice: 100000, gstRate: 3 }, INTRA);
    expect([gold.cgstRate.toString(), gold.cgst.toFixed(2), gold.sgst.toFixed(2), gold.lineValue.toFixed(2)]).toEqual(['1.5', '1500.00', '1500.00', '103000.00']);
    // 0.25% splits exactly 0.125 + 0.125; 1001 × 0.25% = 2.5025 → 2.50 (CGST 1.25125 → 1.25, SGST the rest 1.25).
    const diamond = computeLineGst({ quantity: 1, unitPrice: 1001, gstRate: 0.25 }, INTRA);
    expect([diamond.cgstRate.toString(), diamond.cgst.toFixed(2), diamond.sgst.toFixed(2), diamond.tax.toFixed(2)]).toEqual(['0.125', '1.25', '1.25', '2.50']);
    const out = computeLineGst({ quantity: 2, unitPrice: 50, gstRate: 40 }, INTER);
    expect([out.igst.toFixed(2), out.lineValue.toFixed(2)]).toEqual(['40.00', '140.00']);
  });

  it('adds cess, ad valorem and per unit, rounded on its own', () => {
    // 28% + 12% cess on a car part; plus ₹4.17 a unit on 3 units.
    const line = computeLineGst({ quantity: 3, unitPrice: 1000, gstRate: 28, cessRate: 12, cessPerUnit: 4.17 }, INTRA);
    expect([line.cgst.toFixed(2), line.sgst.toFixed(2), line.cess.toFixed(2), line.tax.toFixed(2), line.lineValue.toFixed(2)]).toEqual(['420.00', '420.00', '372.51', '1212.51', '4212.51']);
    expect(componentsCharged(INTRA, [line])).toEqual(['CGST', 'SGST', 'CESS']);
    expect(componentsCharged(INTER, [computeLineGst({ quantity: 1, unitPrice: 10, gstRate: 18 }, INTER)])).toEqual(['IGST']);
  });

  it('totals the lines', () => {
    const { totals } = computeGst(
      [
        { quantity: 1, unitPrice: 100, gstRate: 18 },
        { quantity: 2, unitPrice: 33.33, discountAmount: 1, gstRate: 5 },
      ],
      INTRA,
    );
    expect(Object.fromEntries(Object.entries(totals).map(([k, v]) => [k, v.toFixed(2)]))).toEqual({
      taxable: '165.66',
      // 100 at 18%: 9 + 9; 65.66 at 5%: 3.28 = 1.64 + 1.64.
      cgst: '10.64',
      sgst: '10.64',
      igst: '0.00',
      cess: '0.00',
      tax: '21.28',
      total: '186.94',
    });
  });

  it('refuses rates that are not notified, and bad lines', () => {
    expect(() => assertAllowedGstRate(3)).not.toThrow();
    expect(() => assertAllowedGstRate('0.25')).not.toThrow();
    expect(() => assertAllowedGstRate(10)).toThrow(/GST must be one of/);
    expect(() => computeLineGst({ quantity: 0, unitPrice: 1, gstRate: 5 }, INTRA)).toThrow(/Quantity/);
    expect(() => computeLineGst({ quantity: 1, unitPrice: 10, discountAmount: 11, gstRate: 5 }, INTRA)).toThrow(/discount/);
  });
});
