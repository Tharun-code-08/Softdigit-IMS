import { BACK_ROW, MENUS, MODULE_OF_KIND, editPickId, isMenuKey, menuId, confirmOrderId, invoiceOrderId, paymentStatusId, postTransferId, parseMenuId, pickId, postReceiptId, receivePickId, rowId, type MenuKey } from './menu-definition';
import { FINDABLE_KINDS } from './document-request';

const keys = Object.keys(MENUS) as MenuKey[];

describe('the menu definition keeps to Meta’s list limits', () => {
  it.each(keys)('%s: titles 24 characters, descriptions 72, at most 9 rows plus the way back', (key) => {
    const menu = MENUS[key];
    expect(menu.title.length).toBeLessThanOrEqual(24);
    expect(menu.button.length).toBeLessThanOrEqual(20);
    expect(menu.body.length).toBeLessThanOrEqual(1024);
    expect(menu.rows.length).toBeGreaterThan(0);
    expect(menu.rows.length).toBeLessThanOrEqual(key === 'main' ? 10 : 9);
    for (const row of menu.rows) {
      expect(row.title.length).toBeLessThanOrEqual(24);
      expect(row.description.length).toBeLessThanOrEqual(72);
      expect(row.key).toMatch(/^[a-z]+$/);
    }
    expect(new Set(menu.rows.map((r) => r.key)).size).toBe(menu.rows.length);
  });

  it('the way back fits too', () => {
    expect(BACK_ROW.title.length).toBeLessThanOrEqual(24);
    expect(BACK_ROW.description.length).toBeLessThanOrEqual(72);
  });

  it('every main-menu row opens a menu that exists, and no section is empty', () => {
    for (const row of MENUS.main.rows) {
      expect(row.action.type).toBe('menu');
      if (row.action.type === 'menu') expect(isMenuKey(row.action.key)).toBe(true);
    }
  });

  it('the main menu is the eight sections of the plan', () => {
    expect(MENUS.main.rows.map((r) => r.title)).toEqual(['Products', 'Purchase Orders', 'Goods Receipt', 'Sales Orders', 'Invoices', 'Bills & Documents', 'Inventory', 'Reports']);
  });

  it('every row that finds documents asks for the right to read that kind', () => {
    for (const key of keys) {
      for (const row of MENUS[key].rows) {
        if (row.action.type === 'find') expect(row.needs).toEqual({ read: row.action.kind });
      }
    }
  });

  it('every kind that can be found has a module that must be on', () => {
    for (const kind of FINDABLE_KINDS) expect(MODULE_OF_KIND[kind]).toBeTruthy();
  });

  it('ids stay inside Meta’s 200 characters and do not look like the documents engine’s or an approval', () => {
    for (const key of keys) {
      for (const row of MENUS[key].rows) {
        const id = row.action.type === 'menu' ? menuId(row.action.key) : rowId(key, row.key);
        expect(id.length).toBeLessThanOrEqual(200);
        expect(id.startsWith('wi:')).toBe(false);
        expect(id).not.toMatch(/approve|cancel/i);
      }
    }
    expect(pickId('invoice', '3f2b8f0e-6c1a-4d3e-9a55-1d2b3c4d5e6f').length).toBeLessThanOrEqual(200);
    expect(editPickId('3f2b8f0e-6c1a-4d3e-9a55-1d2b3c4d5e6f').length).toBeLessThanOrEqual(200);
  });
});

describe('parseMenuId', () => {
  it('reads our ids', () => {
    expect(parseMenuId('m:reports')).toEqual({ type: 'menu', key: 'reports' });
    expect(parseMenuId(' m:main ')).toEqual({ type: 'menu', key: 'main' });
    expect(parseMenuId('a:reports.snapshot')).toMatchObject({ type: 'row', menu: 'reports', row: { key: 'snapshot' } });
    expect(parseMenuId('d:invoice:3f2b8f0e-6c1a-4d3e-9a55-1d2b3c4d5e6f')).toEqual({ type: 'pick', kind: 'invoice', id: '3f2b8f0e-6c1a-4d3e-9a55-1d2b3c4d5e6f' });
    expect(parseMenuId('e:3f2b8f0e-6c1a-4d3e-9a55-1d2b3c4d5e6f')).toEqual({ type: 'edit', id: '3f2b8f0e-6c1a-4d3e-9a55-1d2b3c4d5e6f' });
    expect(parseMenuId(receivePickId('3f2b8f0e-6c1a-4d3e-9a55-1d2b3c4d5e6f'))).toEqual({ type: 'receive', id: '3f2b8f0e-6c1a-4d3e-9a55-1d2b3c4d5e6f' });
    expect(parseMenuId(postReceiptId('3f2b8f0e-6c1a-4d3e-9a55-1d2b3c4d5e6f'))).toEqual({ type: 'post', id: '3f2b8f0e-6c1a-4d3e-9a55-1d2b3c4d5e6f' });
    expect(parseMenuId(postTransferId('3f2b8f0e-6c1a-4d3e-9a55-1d2b3c4d5e6f'))).toEqual({ type: 'transfer', id: '3f2b8f0e-6c1a-4d3e-9a55-1d2b3c4d5e6f' });
    expect(parseMenuId(confirmOrderId('3f2b8f0e-6c1a-4d3e-9a55-1d2b3c4d5e6f'))).toEqual({ type: 'confirm', id: '3f2b8f0e-6c1a-4d3e-9a55-1d2b3c4d5e6f' });
    expect(parseMenuId(invoiceOrderId('3f2b8f0e-6c1a-4d3e-9a55-1d2b3c4d5e6f'))).toEqual({ type: 'invoice', id: '3f2b8f0e-6c1a-4d3e-9a55-1d2b3c4d5e6f' });
    expect(parseMenuId(paymentStatusId('3f2b8f0e-6c1a-4d3e-9a55-1d2b3c4d5e6f'))).toEqual({ type: 'status', id: '3f2b8f0e-6c1a-4d3e-9a55-1d2b3c4d5e6f' });
  });

  it('is null for anything else, and for ids that name nothing', () => {
    for (const text of ['hello', 'approve #4', 'snapshot', 'wi:type:invoice', 'm:nothing', 'a:reports.nothing', 'a:nothing.x', 'd:invoice:not-a-uuid', 'e:not-a-uuid', 'e:', 'r:not-a-uuid', 'g:not-a-uuid', 'c:not-a-uuid', 't:not-a-uuid', 't:', 'i:x', 's:', 'c:3f2b8f0e-6c1a-4d3e-9a55-1d2b3c4d5e6f;drop', 'g:', 'r:3f2b8f0e-6c1a-4d3e-9a55-1d2b3c4d5e6f extra', 'm:main extra', '']) {
      expect(parseMenuId(text)).toBeNull();
    }
  });

  it('knows its menus', () => {
    expect(isMenuKey('main')).toBe(true);
    expect(isMenuKey('toString')).toBe(false);
    expect(isMenuKey('__proto__')).toBe(false);
  });
});
