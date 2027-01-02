import type { ExpectedReading } from './reading-eval';

/**
 * A made-up supplier's bill of four pages and 80 lines, for measuring a long paper: whether the answer fits in the tokens
 * and the time a reading has, whether every page is read, and what it costs. It is printed, so it says nothing about
 * handwriting, and it holds nobody's data.
 */
const ITEMS_BY_PAGE: string[][] = [
  ['Toor dal 1 kg', 'Moong dal 1 kg', 'Urad dal 500 g', 'Chana dal 1 kg', 'Basmati rice 5 kg', 'Ponni rice 10 kg', 'Wheat flour 5 kg', 'Maida 1 kg', 'Rava 500 g', 'Besan 500 g', 'Sugar 1 kg', 'Jaggery 500 g', 'Salt 1 kg', 'Tamarind 250 g', 'Groundnut oil 1 L', 'Sunflower oil 1 L', 'Coconut oil 500 ml', 'Gingelly oil 500 ml', 'Ghee 200 ml', 'Vermicelli 200 g'],
  ['Red chilli powder 100 g', 'Turmeric powder 100 g', 'Coriander powder 200 g', 'Cumin seeds 100 g', 'Mustard seeds 100 g', 'Black pepper 50 g', 'Cardamom 25 g', 'Cloves 25 g', 'Cinnamon 50 g', 'Fennel seeds 100 g', 'Sambar powder 200 g', 'Rasam powder 100 g', 'Garam masala 50 g', 'Tea leaves 250 g', 'Coffee powder 200 g', 'Milk powder 500 g', 'Mango pickle 300 g', 'Lemon pickle 300 g', 'Tomato ketchup 500 g', 'Honey 250 g'],
  ['Bathing soap 100 g', 'Washing soap 250 g', 'Detergent powder 1 kg', 'Dishwash bar 200 g', 'Floor cleaner 1 L', 'Toilet cleaner 500 ml', 'Glass cleaner 500 ml', 'Hand wash 200 ml', 'Shampoo 180 ml', 'Toothpaste 150 g', 'Toothbrush soft', 'Hair oil 200 ml', 'Talcum powder 100 g', 'Shaving cream 70 g', 'Comb large', 'Match box', 'Candle white', 'Incense sticks 100 g', 'Mosquito coil', 'Phenyl 1 L'],
  ['Ruled notebook 200 pages', 'Long notebook 100 pages', 'Ball pen blue', 'Ball pen black', 'Gel pen blue', 'Pencil HB', 'Eraser white', 'Sharpener steel', 'Scale 30 cm', 'Geometry box', 'Wax crayons', 'Sketch pens', 'Glue stick 15 g', 'Gum bottle 150 ml', 'Cello tape', 'Brown tape', 'Stapler small', 'Stapler pins', 'Brown envelope', 'Chart paper white'],
];
const UNITS = ['pcs', 'box', 'pkt', 'doz'];

/** An A4 page at 150 dots an inch. */
const PAGE = { width: 1240, height: 1754 };
const COLUMNS = { number: 70, item: 150, quantity: 760, unit: 800, rate: 980, amount: 1170 };

type BillLine = { name: string; quantity: number; unit: string; rate: number; amount: number };

/** Figures that differ from line to line, so that a value taken from the row above or below is seen as wrong. */
const billLines: BillLine[] = ITEMS_BY_PAGE.flat().map((name, i) => {
  const quantity = ((i * 7) % 23) + 2;
  const rate = 18 + ((i * 37) % 311) + (i % 3 === 0 ? 0.5 : 0);
  return { name, quantity, unit: UNITS[i % UNITS.length], rate, amount: quantity * rate };
});

const text = (x: number, y: number, value: string, more = '') => `<text x="${x}" y="${y}" ${more}>${value}</text>`;
const right = (x: number, y: number, value: string) => text(x, y, value, 'text-anchor="end"');

function pageSvg(page: number): string {
  const before = ITEMS_BY_PAGE.slice(0, page).flat().length;
  const lines = billLines.slice(before, before + ITEMS_BY_PAGE[page].length);
  const last = page === ITEMS_BY_PAGE.length - 1;
  const rows = lines.map((line, i) => {
    const y = 330 + i * 62;
    return [
      text(COLUMNS.number, y, String(before + i + 1)),
      text(COLUMNS.item, y, line.name),
      right(COLUMNS.quantity, y, String(line.quantity)),
      text(COLUMNS.unit, y, line.unit),
      right(COLUMNS.rate, y, line.rate.toFixed(2)),
      right(COLUMNS.amount, y, line.amount.toFixed(2)),
    ].join('');
  });
  const total = billLines.reduce((sum, line) => sum + line.amount, 0);
  return [
    `<svg xmlns="http://www.w3.org/2000/svg" width="${PAGE.width}" height="${PAGE.height}" font-family="sans-serif" font-size="28" fill="#222">`,
    '<rect width="100%" height="100%" fill="#fbfaf5"/>',
    text(COLUMNS.number, 90, 'EXAMPLE WHOLESALE TRADERS', 'font-size="40" font-weight="bold"'),
    text(COLUMNS.number, 145, 'Bill No. 4471     Date 02/01/2027     To: Example Stores'),
    right(COLUMNS.amount, 90, `Page ${page + 1} of ${ITEMS_BY_PAGE.length}`),
    '<path d="M60 215H1180M60 275H1180" stroke="#222"/>',
    text(COLUMNS.number, 255, 'No.'),
    text(COLUMNS.item, 255, 'Item'),
    right(COLUMNS.quantity, 255, 'Qty'),
    text(COLUMNS.unit, 255, 'Unit'),
    right(COLUMNS.rate, 255, 'Rate'),
    right(COLUMNS.amount, 255, 'Amount'),
    ...rows,
    last ? right(COLUMNS.amount, 1640, `Total Rs. ${total.toFixed(2)}`) : right(COLUMNS.amount, 1640, 'Continued on the next page'),
    '</svg>',
  ].join('\n');
}

/** The bill's pages as drawings, in order, and what is written on them. */
export function madeUpBill(): { pages: string[]; expected: ExpectedReading } {
  return {
    pages: ITEMS_BY_PAGE.map((_, page) => pageSvg(page)),
    expected: {
      kind: 'SUPPLIER_BILL',
      party: 'Example Wholesale Traders',
      lines: billLines.map(({ name, ...figures }) => ({ names: [name], ...figures })),
    },
  };
}
