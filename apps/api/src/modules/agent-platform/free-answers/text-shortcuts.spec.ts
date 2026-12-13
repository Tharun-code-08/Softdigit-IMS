import { parseTextShortcut } from './text-shortcuts';

describe('typed questions answered from live data', () => {
  // Written first: these carry something a fixed answer would ignore, so they stay with the AI.
  it.each([
    'stock of pens in Pune',
    'stock of pens yesterday',
    'stock of pens and pencils',
    'stock of it',
    'stock of all items',
    'stock value',
    'what is the value of stock',
    'how many customers do we have',
    'how much money do we have',
    'how much did we sell to Ravi today',
    'sales today in Pune store',
    'sales today and yesterday',
    'why are sales low this month',
    'compare sales this month and last month',
    'top selling items in Pune',
    'create a purchase order for low stock items',
    'how do I check stock of pens',
    'add 5 pens to stock',
    'low stock alert settings',
    'aaj ki sale kaise badhaye',
    'what is low on stock in the back store',
  ])('leaves %p to the assistant', (text) => {
    expect(parseTextShortcut(text)).toBeNull();
  });

  it.each([
    ['stock of blue pens', 'blue pens'],
    ['What is the stock of Blue Pen?', 'blue pen'],
    ['show me stock for A4 paper', 'a4 paper'],
    ['how much sugar do we have', 'sugar'],
    ['how many blue pens are in stock?', 'blue pens'],
    ['sugar ka stock kitna hai', 'sugar'],
    ['parle g stock kitna hai', 'parle g'],
    ['please check stock of rice', 'rice'],
  ])('%p asks for the stock of %p', (text, product) => {
    expect(parseTextShortcut(text)).toEqual({ key: 'stock_of', product });
  });

  it.each([
    ["today's sales", 'today'],
    ['sales today', 'today'],
    ['how much did we sell yesterday?', 'yesterday'],
    ['total revenue this week', 'week'],
    ['sales this month', 'month'],
    ['show me last month sales', 'last_month'],
    ['aaj ki sale kitni hai', 'today'],
    ['kal ki bikri', 'yesterday'],
  ])('%p asks for sales %s', (text, period) => {
    expect(parseTextShortcut(text)).toEqual({ key: 'sales', period });
  });

  it.each([
    ["what's low?", 'low_stock'],
    ['which items are running low', 'low_stock'],
    ['kya kam hai', 'low_stock'],
    ['who owes me money?', 'unpaid'],
    ['overdue invoices', 'overdue'],
  ])('%p is %s', (text, key) => {
    expect(parseTextShortcut(text)).toEqual({ key });
  });

  it('reads the period of top sellers', () => {
    expect(parseTextShortcut('top selling items this week')).toEqual({ key: 'top_selling', days: 7 });
    expect(parseTextShortcut('best sellers')).toEqual({ key: 'top_selling', days: 30 });
  });
});
