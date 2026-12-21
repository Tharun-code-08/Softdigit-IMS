import { similarity } from '../agent-platform/free-answers/embedding.service';

/**
 * The known-incident detection's pure parts: clustering the tickets that name the same problem, naming a cluster, and
 * the context lines the bot gets when its customer's problem is one of the crowd's. Shaping and pairing only; the
 * database and the embeddings service live in the detection service.
 */

/** One open ticket the detector may cluster: its id, whose company it is, and what it says. */
export type ClusterInput = { id: string; companyId: string; category: string | null; signature: string; vector: Float32Array | Uint8Array | null };

/** A group of tickets naming one problem. */
export type Cluster = ClusterInput[];

/** How much of a say the meaning comparison gets, on the keyword-only scale (an escalation reason is a free text). */
export const SIM_THRESHOLD = 0.82;

/** A pattern must gather at least this many tickets from at least two companies before it is one. */
export const MIN_TICKETS = 3;
export const MIN_COMPANIES = 2;

/**
 * Greedy clustering: every two tickets that say the same thing (or the same meaning, with their vectors in) land in
 * one group; groups that are too small, or all one company, are not a pattern. Pure, so the thresholds are tested.
 */
export function clusterTickets(tickets: ClusterInput[], similarityMin = SIM_THRESHOLD, minTickets = MIN_TICKETS, minCompanies = MIN_COMPANIES): Cluster[] {
  const group = new Map<ClusterInput, ClusterInput>();
  const find = (x: ClusterInput): ClusterInput => {
    let root = x;
    while (group.get(root) && group.get(root) !== root) root = group.get(root)!;
    for (let current = x; group.get(current) && group.get(current) !== current; current = group.get(current)!) group.set(current, root);
    return root;
  };
  for (const ticket of tickets) group.set(ticket, ticket);
  for (let i = 0; i < tickets.length; i += 1) {
    for (let j = i + 1; j < tickets.length; j += 1) {
      const a = tickets[i]!;
      const b = tickets[j]!;
      const same = sameProblem(a, b, similarityMin);
      if (!same) continue;
      const ra = find(a);
      const rb = find(b);
      if (ra !== rb) group.set(rb, ra);
    }
  }
  const groups = new Map<ClusterInput, Cluster>();
  for (const ticket of tickets) {
    const root = find(ticket);
    const members = groups.get(root) ?? [];
    members.push(ticket);
    groups.set(root, members);
  }
  return [...groups.values()].filter((members) => members.length >= minTickets && new Set(members.map((member) => member.companyId)).size >= minCompanies);
}

/** Two tickets name one problem: the same words, a strong shared vocabulary, or the same meaning. */
export function sameProblem(a: ClusterInput, b: ClusterInput, similarityMin = SIM_THRESHOLD): boolean {
  if (a.signature.trim().toLowerCase() === b.signature.trim().toLowerCase()) return true;
  const aw = new Set(wordsOf(a.signature));
  const bw = wordsOf(b.signature);
  if ([...aw].filter((word) => bw.includes(word)).length >= 3) return true;
  return similarity(a.vector, b.vector) >= similarityMin;
}

/** The signature's content words, short and distinct: a cheap vocabulary overlap check when vectors are missing. */
const wordsOf = (signature: string): string[] =>
  signature
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((word) => word.length > 3);

/** The cluster's name, for humans scanning the list: its most descriptive ticket's own words. */
export function signatureOf(members: ClusterInput[]): string {
  const longest = members.reduce((best, member) => (member.signature.length > best.signature.length ? member : best), members[0]!);
  return longest.signature.slice(0, 200);
}

export const countCompanies = (members: ClusterInput[]): number => new Set(members.map((member) => member.companyId)).size;

/** Whether the text of a fresh ticket matches an already-known cluster (a representative vector), so it can join it. */
export function clusterMatch(candidate: { signature: string; vector: Float32Array | Uint8Array | null }, representativeVector: Float32Array | Uint8Array | null, knownSignature: string, similarityMin = SIM_THRESHOLD): boolean {
  if (candidate.signature.trim().toLowerCase() === knownSignature.trim().toLowerCase()) return true;
  return similarity(candidate.vector, representativeVector) >= Math.min(similarityMin + 0.04, 0.95);
}
