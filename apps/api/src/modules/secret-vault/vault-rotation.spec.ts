import { randomBytes } from 'crypto';
import { keyringFromEnv, openSecret, sealSecret, type Keyring } from './vault-crypto';
import { rewrapStaleSecrets, secretsByKey, type RotationDb } from './vault-rotation';

const A = '11111111-1111-4111-8111-111111111111';
const B = '22222222-2222-4222-8222-222222222222';
const keyA = randomBytes(32).toString('base64');
const keyB = randomBytes(32).toString('base64');
const oldOnly = keyringFromEnv({ SECRET_VAULT_KEYS: `k1:${keyA}` });
const both = keyringFromEnv({ SECRET_VAULT_KEYS: `k1:${keyA},k2:${keyB}`, SECRET_VAULT_ACTIVE_KEY: 'k2' });

type Row = { id: string; companyId: string; name: string; kekId: string; wrappedKey: string; ciphertext: string; version: number };

/** An in-memory tenant_secrets / audit_logs pair behind the calls the rotation makes. */
function vault(rows: Row[], beforeUpdate?: (row: Row) => void) {
  const audits: { companyId: string; action: string; entityId: string; newValues: Record<string, unknown> }[] = [];
  const matches = (row: Row, where: { kekId?: { not: string }; companyId?: string; id?: { notIn: string[] } }) =>
    (!where.kekId || row.kekId !== where.kekId.not) && (!where.companyId || row.companyId === where.companyId) && (!where.id || !where.id.notIn.includes(row.id));
  const db = {
    tenantSecret: {
      findMany: jest.fn(async ({ where, take }: { where: Parameters<typeof matches>[1]; take: number }) =>
        rows.filter((r) => matches(r, where)).sort((x, y) => x.id.localeCompare(y.id)).slice(0, take).map((r) => ({ ...r })),
      ),
      updateMany: jest.fn(async ({ where, data }: { where: { id: string; kekId: string; version: number }; data: Partial<Row> }) => {
        const row = rows.find((r) => r.id === where.id)!;
        beforeUpdate?.(row);
        if (row.kekId !== where.kekId || row.version !== where.version) return { count: 0 };
        Object.assign(row, data);
        return { count: 1 };
      }),
      groupBy: jest.fn(async () => {
        const counts = new Map<string, number>();
        for (const r of rows) counts.set(r.kekId, (counts.get(r.kekId) ?? 0) + 1);
        return [...counts].sort(([x], [y]) => x.localeCompare(y)).map(([kekId, n]) => ({ kekId, _count: { _all: n } }));
      }),
    },
    auditLog: { create: jest.fn(async ({ data }: { data: (typeof audits)[number] }) => audits.push(data)) },
  };
  return { db: db as unknown as RotationDb, audits, raw: db };
}

const secret = (id: string, companyId: string, name: string, value: string, keyring: Keyring): Row => ({
  id,
  companyId,
  name,
  version: 1,
  ...sealSecret(keyring, companyId, name, value),
});

describe('rewrapStaleSecrets', () => {
  it('moves every secret onto the active key without changing its value, and audits each one', async () => {
    const rows = [secret('1', A, 'ERP_TOKEN', 'sk_erp', oldOnly), secret('2', B, 'ERP_TOKEN', 'sk_other', oldOnly), secret('3', A, 'NEW', 'n', both)];
    const { db, audits } = vault(rows);

    const result = await rewrapStaleSecrets(db, both);

    expect(result).toEqual({ rewrapped: 2, changedMeanwhile: 0, failed: [] });
    expect(rows.map((r) => r.kekId)).toEqual(['k2', 'k2', 'k2']);
    expect(openSecret(both, A, 'ERP_TOKEN', rows[0])).toBe('sk_erp');
    expect(openSecret(both, B, 'ERP_TOKEN', rows[1])).toBe('sk_other');
    // The old key alone no longer opens them: k1 can be removed.
    expect(() => openSecret(oldOnly, A, 'ERP_TOKEN', rows[0])).toThrow();
    expect(audits).toEqual([
      expect.objectContaining({ companyId: A, action: 'SECRET_REWRAPPED', entityId: '1', newValues: { name: 'ERP_TOKEN', version: 1, fromKey: 'k1', toKey: 'k2' } }),
      expect.objectContaining({ companyId: B, action: 'SECRET_REWRAPPED', entityId: '2' }),
    ]);
    expect(JSON.stringify(audits)).not.toMatch(/sk_erp|sk_other/);
    expect(await secretsByKey(db)).toEqual({ k2: 3 });
  });

  it("limits a run to one company's secrets", async () => {
    const rows = [secret('1', A, 'X', 'a', oldOnly), secret('2', B, 'X', 'b', oldOnly)];
    const { db } = vault(rows);
    expect((await rewrapStaleSecrets(db, both, A)).rewrapped).toBe(1);
    expect(rows.map((r) => [r.companyId, r.kekId])).toEqual([[A, 'k2'], [B, 'k1']]);
  });

  it('leaves a secret its tenant rotated meanwhile, rather than writing the old value back', async () => {
    const rows = [secret('1', A, 'ERP_TOKEN', 'old-value', oldOnly)];
    // A PUT lands between the read and the write: a new value, under the active key.
    const { db, audits } = vault(rows, (row) => Object.assign(row, { ...sealSecret(both, A, 'ERP_TOKEN', 'new-value'), version: 2 }));

    expect(await rewrapStaleSecrets(db, both)).toEqual({ rewrapped: 0, changedMeanwhile: 1, failed: [] });
    expect(openSecret(both, A, 'ERP_TOKEN', rows[0])).toBe('new-value');
    expect(audits).toEqual([]);
  });

  it('reports secrets it cannot open and carries on with the rest', async () => {
    const gone = keyringFromEnv({ SECRET_VAULT_KEYS: `k0:${randomBytes(32).toString('base64')}` });
    const corrupt = { ...secret('2', A, 'BROKEN', 'x', oldOnly), ciphertext: secret('9', A, 'OTHER', 'y', oldOnly).ciphertext };
    const rows = [secret('1', A, 'LOST', 'x', gone), corrupt, secret('3', B, 'OK', 'z', oldOnly)];
    const { db, raw } = vault(rows);

    const result = await rewrapStaleSecrets(db, both);

    expect(result.rewrapped).toBe(1);
    expect(result.failed).toEqual([
      { companyId: A, name: 'LOST', kekId: 'k0', reason: 'Vault key "k0" is no longer configured' },
      { companyId: A, name: 'BROKEN', kekId: 'k1', reason: 'Stored secret could not be decrypted' },
    ]);
    expect(rows.map((r) => r.kekId)).toEqual(['k0', 'k1', 'k2']);
    // Failed rows are not read again, so the run ends.
    expect(raw.tenantSecret.findMany).toHaveBeenCalledTimes(2);
    expect(await secretsByKey(db)).toEqual({ k0: 1, k1: 1, k2: 1 });
  });

  it('works through a vault larger than one batch', async () => {
    const rows = Array.from({ length: 450 }, (_, i) => secret(String(i).padStart(4, '0'), A, `S${i}`, `v${i}`, oldOnly));
    const { db, raw } = vault(rows);
    expect((await rewrapStaleSecrets(db, both)).rewrapped).toBe(450);
    expect(raw.tenantSecret.findMany).toHaveBeenCalledTimes(4);
    expect(openSecret(both, A, 'S449', rows[449])).toBe('v449');
  });
});

type NumberRow = { id: string; companyId: string; employeeId: string; kind?: string; kekId: string | null; wrappedKey: string | null; ciphertext: string | null };

/** An in-memory employee_secrets, hr_bank_accounts or hr_pay_changes. As in SQL, `not` never finds a row without a key. */
const numbersIn = (rows: NumberRow[]) => ({
  findMany: async ({ where, take }: { where: { kekId: { not: string }; companyId?: string; id?: { gt: string } }; take: number }) =>
    rows
      .filter((r) => r.kekId !== null && r.kekId !== where.kekId.not && (!where.companyId || r.companyId === where.companyId) && (!where.id || r.id > where.id.gt))
      .sort((x, y) => x.id.localeCompare(y.id)).slice(0, take).map((r) => ({ ...r })),
  updateMany: async ({ where, data }: { where: { id: string; ciphertext: string }; data: Partial<NumberRow> }) => {
    const found = rows.filter((r) => r.id === where.id && r.ciphertext === where.ciphertext);
    for (const row of found) Object.assign(row, data);
    return { count: found.length };
  },
  groupBy: async () => [...new Set(rows.map((r) => r.kekId))].map((kekId) => ({ kekId, _count: { _all: rows.filter((r) => r.kekId === kekId).length } })),
});

describe('the account numbers of staff', () => {
  const NAME = 'employee:asha:BANK_ACCOUNT';
  const newOnly = keyringFromEnv({ SECRET_VAULT_KEYS: `k2:${keyB}` });
  const inLine = (id: string, value: string) => ({ id, companyId: A, employeeId: 'asha', ...sealSecret(oldOnly, A, NAME, value) });
  const inRecord = (id: string, value: string) => ({ ...inLine(id, value), kind: 'BANK_ACCOUNT' });
  function staff(records: NumberRow[], lines: NumberRow[] = [], changes: NumberRow[] = []) {
    const { raw, audits } = vault([]);
    return { audits, db: { ...raw, employeeSecret: numbersIn(records), hrBankAccount: numbersIn(lines), hrPayChange: numbersIn(changes) } as unknown as RotationDb };
  }

  it('one that does not open is reported, from the record and from a line, and not tried again, and the next one is sealed all the same', async () => {
    const [moved, whole] = [{ ...inRecord('1', '500011112222'), employeeId: 'bala' }, inRecord('2', '500011112222')];
    const { db, audits } = staff([moved, whole], [{ ...inLine('3', '600033334444'), employeeId: 'ravi' }]);
    const lost = (employeeId: string) => ({ companyId: A, name: `employee:${employeeId}:BANK_ACCOUNT`, kekId: 'k1', reason: 'Stored secret could not be decrypted' });
    expect(await rewrapStaleSecrets(db, both)).toEqual({ rewrapped: 1, changedMeanwhile: 0, failed: [lost('bala'), lost('ravi')] });
    expect(openSecret(newOnly, A, NAME, whole)).toBe('500011112222');
    expect(audits).toEqual([expect.objectContaining({ companyId: A, action: 'SECRET_REWRAPPED', entityType: 'EmployeeSecret', entityId: '2', newValues: { kind: 'BANK_ACCOUNT', fromKey: 'k1', toKey: 'k2' } })]);
  });

  it('are sealed again in the record and in every line, past ones too; a line without a number has no key', async () => {
    const [record, past, current] = [inRecord('1', '500011112222'), inLine('2', '600033334444'), inLine('3', '500011112222')];
    const withoutNumber = { id: '4', companyId: A, employeeId: 'asha', kekId: null, wrappedKey: null, ciphertext: null };
    const { db, audits } = staff([record], [past, current, withoutNumber]);
    expect(await secretsByKey(db)).toEqual({ k1: 3 });

    expect(await rewrapStaleSecrets(db, both)).toEqual({ rewrapped: 3, changedMeanwhile: 0, failed: [] });

    expect([record, past, current].map((row) => openSecret(newOnly, A, NAME, row))).toEqual(['500011112222', '600033334444', '500011112222']);
    expect(withoutNumber).toMatchObject({ kekId: null, wrappedKey: null, ciphertext: null });
    expect(audits.map(({ entityId }) => entityId)).toEqual(['1', '2', '3']);
    expect(audits[1]).toMatchObject({ companyId: A, action: 'SECRET_REWRAPPED', entityType: 'HrBankAccount', newValues: { kind: 'BANK_ACCOUNT', fromKey: 'k1', toKey: 'k2' } });
    expect(await secretsByKey(db)).toEqual({ k2: 3 });
  });

  it('one that waits for the Owner is sealed again too, and counted', async () => {
    const waits = { ...inLine('5', '600033334444'), kind: 'BANK' };
    const withoutNumber = { id: '6', companyId: A, employeeId: 'asha', kind: 'PAY_SET', kekId: null, wrappedKey: null, ciphertext: null };
    const { db, audits } = staff([], [], [waits, withoutNumber]);
    expect(await secretsByKey(db)).toEqual({ k1: 1 });
    expect(await rewrapStaleSecrets(db, both)).toEqual({ rewrapped: 1, changedMeanwhile: 0, failed: [] });
    expect(openSecret(newOnly, A, NAME, waits)).toBe('600033334444');
    expect(audits).toEqual([expect.objectContaining({ entityType: 'HrPayChange', entityId: '5', newValues: { kind: 'BANK_ACCOUNT', fromKey: 'k1', toKey: 'k2' } })]);
    expect(await secretsByKey(db)).toEqual({ k2: 1 });
  });
});
