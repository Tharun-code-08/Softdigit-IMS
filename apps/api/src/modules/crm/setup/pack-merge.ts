import { isDeepStrictEqual } from 'node:util';
import { FACT_STATUS, type CrmSetup } from './crm-setup.schema';

/**
 * Lays a pack on a shop's setup without overwriting what the shop changed. Three setups are compared: what the pack
 * gave before (`base`), what it gives now (`next`) and what the shop has (`current`). Only what the shop left as the
 * pack gave it is changed. Nothing is ever removed, because leads may use it: it is switched off. The shop's order
 * stays, and what is new goes in beside its neighbours.
 *
 * Never touched: which features are on, who gets leads, who approves deals, the customer group, the WhatsApp choice,
 * how many emails may go in a day and the first message of the AI. Those are about this company, not its kind of business.
 */
export type Merged = { document: CrmSetup; kept: string[] };

type Keyed = { key: string };
type How<T> = {
  /** The pack's entry, with what may never change taken from the shop's. */
  take: (mine: T, theirs: T) => T;
  off: (mine: T) => T;
  same?: (a: T, b: T) => boolean;
  /** Keys a new entry may not have, because something else has them. */
  taken?: ReadonlySet<string>;
  left?: (mine: T) => void;
};

const byKey = <T extends Keyed>(list: T[]) => new Map(list.map((one) => [one.key, one]));
/** Puts `one` after the entry the pack has before it, or before the one the pack has after it, or last. */
function slot<T extends Keyed>(list: T[], one: T, order: string[]) {
  const at = order.indexOf(one.key);
  const found = (keyed: string[]) => keyed.map((key) => list.findIndex((each) => each.key === key)).find((i) => i >= 0);
  const before = found(order.slice(0, at).reverse());
  const after = before === undefined ? found(order.slice(at + 1)) : undefined;
  list.splice(before !== undefined ? before + 1 : (after ?? list.length), 0, one);
}
const keys = (list: Keyed[]) => list.map((one) => one.key);

function mergeList<T extends Keyed>(current: T[], base: T[], next: T[], how: How<T>): T[] {
  const same = how.same ?? isDeepStrictEqual;
  const [mine, before, theirs] = [byKey(current), byKey(base), byKey(next)];
  const back: T[] = [];
  const merged = current.flatMap((one) => {
    const was = before.get(one.key);
    const now = theirs.get(one.key);
    if (was && same(one, was)) return now ? how.take(one, now) : how.off(one);
    // The pack's own entry, switched off when another pack took its place: it comes back with its pack.
    if (!was && now && !same(one, now) && same(one, how.off(now))) {
      back.push(how.take(one, now));
      return [];
    }
    if (now && !same(one, now)) how.left?.(one);
    return one;
  });
  // What the pack gave before and the shop took away is not brought back.
  const added = next.filter((one) => !mine.has(one.key) && !before.has(one.key) && !how.taken?.has(one.key));
  const order = keys(next);
  // In the pack's order, so that each finds the one before it. Going back may have left them at the end.
  for (const one of [...back, ...added].sort((a, b) => order.indexOf(a.key) - order.indexOf(b.key))) slot(merged, one, order);
  return merged;
}

/** A value that is not a list is replaced only while the shop has the pack's. */
const value = <T>(mine: T, was: T, now: T): T => (isDeepStrictEqual(mine, was) ? now : mine);

export function mergePack(current: CrmSetup, base: CrmSetup, next: CrmSetup): Merged {
  const kept: string[] = [];
  const left = (what: string) => (mine: { name?: string; label?: string }) => kept.push(`${what}: ${mine.name ?? mine.label}`);
  const off = <T extends { active: boolean }>(mine: T): T => ({ ...mine, active: false });
  const plain = <T>(_mine: T, theirs: T) => theirs;

  const statuses = mergeList(current.statuses, base.statuses, next.statuses, {
    take: (mine, theirs) => ({ ...theirs, kind: mine.kind }),
    off: (mine) => (Object.values(FACT_STATUS).includes(mine.key as never) ? mine : off(mine)),
    left: left('Status'),
  });
  const sources = mergeList(current.sources, base.sources, next.sources, { take: plain, off, left: left('Source') });
  // Questions and fields answer under the same keys, so neither may take a key of the other.
  const fields = mergeList(current.fields, base.fields, next.fields, { take: (mine, theirs) => ({ ...theirs, type: mine.type }), off, taken: new Set(keys(current.questions)), left: left('Field') });
  const questions = mergeList(current.questions, base.questions, next.questions, {
    take: plain,
    off: (mine) => (mine.key === 'need' ? mine : { ...mine, needed: false }),
    taken: new Set(keys(fields)),
    left: left('Question'),
  });
  const lostReasons = mergeList(current.lostReasons, base.lostReasons, next.lostReasons, { take: plain, off, left: left('Reason for a lost sale') });
  const automations = mergeList(current.automations, base.automations, next.automations, {
    take: (mine, theirs) => ({ ...theirs, active: mine.active, activeSince: mine.activeSince }),
    off,
    same: (a, b) => isDeepStrictEqual({ ...a, activeSince: null }, { ...b, activeSince: null }),
    left: left('Automation'),
  });
  const pipelines = current.pipelines.map((mine) => {
    const was = base.pipelines.find((one) => one.key === mine.key);
    const now = next.pipelines.find((one) => one.key === mine.key);
    if (!now) return was && isDeepStrictEqual(mine, was) ? off(mine) : mine;
    return {
      ...mine,
      name: was ? value(mine.name, was.name, now.name) : mine.name,
      stages: mergeList(mine.stages, was?.stages ?? [], now.stages, {
        take: (stage, theirs) => ({ ...theirs, kind: stage.kind }),
        // A sale can always be won and lost.
        off: (stage) => (stage.kind === 'OPEN' ? off(stage) : stage),
        left: left('Sales stage'),
      }),
    };
  });
  const newPipelines = next.pipelines.filter((one) => !current.pipelines.some((mine) => mine.key === one.key) && !base.pipelines.some((was) => was.key === one.key));
  const byRole = (setup: CrmSetup) => setup.layouts.map((one) => ({ ...one, key: one.role }));
  const layouts = mergeList(byRole(current), byRole(base), byRole(next), { take: plain, off: (mine) => mine }).map(({ key: _key, ...one }) => one);

  return {
    kept,
    document: {
      ...current,
      pack: next.pack,
      packVersion: next.packVersion,
      statuses,
      sources,
      fields,
      questions,
      lostReasons,
      automations,
      pipelines: [...pipelines, ...newPipelines],
      layouts,
      // The shop's own; a pack brings none yet.
      moreFields: value(current.moreFields, base.moreFields, next.moreFields),
      checks: value(current.checks, base.checks, next.checks),
      // A pack may hide more, and never shows what the shop hides.
      hidden: [...current.hidden, ...next.hidden.filter((one) => !current.hidden.some((mine) => mine.key === one.key) && !base.hidden.some((was) => was.key === one.key))],
      shopSeesAll: value(current.shopSeesAll, base.shopSeesAll, next.shopSeesAll),
      customerMoney: value(current.customerMoney, base.customerMoney, next.customerMoney),
      cleanup: value(current.cleanup, base.cleanup, next.cleanup),
      loyalty: value(current.loyalty, base.loyalty, next.loyalty),
      visits: value(current.visits, base.visits, next.visits),
      service: value(current.service, base.service, next.service),
      ownerMay: value(current.ownerMay, base.ownerMay, next.ownerMay),
      staffReports: value(current.staffReports, base.staffReports, next.staffReports),
      dashboardBoxes: value(current.dashboardBoxes, base.dashboardBoxes, next.dashboardBoxes),
      workingHours: value(current.workingHours, base.workingHours, next.workingHours),
      scoring: value(current.scoring, base.scoring, next.scoring),
      ai: { ...value({ ...current.ai, firstTemplate: null }, { ...base.ai, firstTemplate: null }, { ...next.ai, firstTemplate: null }), firstTemplate: current.ai.firstTemplate },
      conversion: {
        keepSalesPerson: value(current.conversion.keepSalesPerson, base.conversion.keepSalesPerson, next.conversion.keepSalesPerson),
        askGstin: value(current.conversion.askGstin, base.conversion.askGstin, next.conversion.askGstin),
        startQuotation: value(current.conversion.startQuotation, base.conversion.startQuotation, next.conversion.startQuotation),
        customerGroupId: current.conversion.customerGroupId,
      },
    },
  };
}
