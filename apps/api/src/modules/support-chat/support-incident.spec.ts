import { clusterTickets, signatureOf, clusterMatch, MIN_COMPANIES, MIN_TICKETS, SIM_THRESHOLD, type ClusterInput } from './support-incident';

/** A vector that always says "same meaning" (1.0) or "different meaning" (0), for deterministic clustering. */
const vec = (same: boolean): Float32Array => Float32Array.from(same ? [1, 0, 0] : [0, 1, 0]);

const ticket = (id: string, companyId: string, signature: string, same: boolean, category: string | null = 'other'): ClusterInput => ({ id, companyId, category, signature, vector: vec(same) });

describe('clusterTickets', () => {
  it('groups the tickets of several companies that name the same problem, not one customer repeating', () => {
    const clusters = clusterTickets([
      ticket('t1', 'co-1', 'WhatsApp integration failing after last update', true),
      ticket('t2', 'co-2', 'WhatsApp integration failing after last update', true),
      ticket('t3', 'co-3', 'Integration to whatsApp stopped, no messages sent', true),
    ]);
    expect(clusters.length).toBe(1);
    expect(clusters[0]!.map((ticket) => ticket.id).sort()).toEqual(['t1', 't2', 't3']);
  });

  it('refuses a crowd of one: the same company complaining three times is not platform-wide', () => {
    const clusters = clusterTickets([
      ticket('t1', 'co-1', 'GR not posted', true),
      ticket('t2', 'co-1', 'GR will not post', true),
      ticket('t3', 'co-1', 'gr does not move stock', true),
    ]);
    expect(clusters).toEqual([]);
  });

  it('needs at least three tickets before calling anything an incident', () => {
    const clusters = clusterTickets([ticket('t1', 'co-1', 'X broke', true), ticket('t2', 'co-2', 'X broke too', true)], SIM_THRESHOLD, MIN_TICKETS, MIN_COMPANIES);
    expect(clusters).toEqual([]);
  });

  it('separates two problems that merely sound alike, when the meaning differs', () => {
    const clusters = clusterTickets([
      ticket('t1', 'co-1', 'WhatsApp messages not sent', true),
      ticket('t2', 'co-2', 'WhatsApp messages not sent', true),
      ticket('t3', 'co-3', 'WhatsApp messages not sent', true),
      ticket('t4', 'co-4', 'Payroll export fails with an error', false),
      ticket('t5', 'co-5', 'Payroll export fails with an error', false),
      ticket('t6', 'co-6', 'Payroll export fails with an error', false),
    ]);
    expect(clusters.length).toBe(2);
    expect(new Set(clusters.map((members) => members[0]!.signature))).toEqual(new Set(['WhatsApp messages not sent', 'Payroll export fails with an error']));
  });

  it('shares a vocabulary without vectors: three content words in common is enough', () => {
    const clusters = clusterTickets([
      ticket('t1', 'co-1', 'goods issue posting does not deduct the stock quantity', false),
      ticket('t2', 'co-2', 'the goods issue will not deduct stock quantity after posting', false),
      ticket('t3', 'co-3', 'quantity deduction missing from goods issue posting', false),
    ]);
    expect(clusters.length).toBe(1);
  });
});

describe('signatureOf', () => {
  it('names the pattern with its most descriptive ticket', () => {
    const members = [ticket('t1', 'co-1', 'it broke', true), ticket('t2', 'co-2', 'the integration stopped sending after the update', true)];
    expect(signatureOf(members)).toBe('the integration stopped sending after the update');
  });
});

describe('clusterMatch', () => {
  it('joins a fresh ticket to a pattern by identical words or close meaning', () => {
    expect(clusterMatch({ signature: 'whatsapp failing', vector: vec(true) }, vec(true), 'whatsapp failing')).toBe(true);
    expect(clusterMatch({ signature: 'other words entirely', vector: vec(true) }, vec(true), 'whatsapp failing')).toBe(true);
    expect(clusterMatch({ signature: 'other words entirely', vector: vec(false) }, vec(true), 'whatsapp failing')).toBe(false);
  });
});
