import { describeError } from '@/lib/errors';
import { sentAmount } from '@/lib/hr/amounts';
import type { HrRequest } from '@/lib/hr/answer-request';
import type { PayInput } from '@/lib/hr/input-types';
import { changedMeanwhile, mayBeSaved, saveEnd, saveProblem, type SaveProblem } from '@/lib/hr/save-problem';
import { requestKeyFor, type RequestKey } from '@/lib/request-key';

/**
 * Several numbers of one window, which the server takes one by one: they are sent in turn, and the first that does not go through stops the
 * others. What went before it is saved, so the window has to say so. After a lost answer what is stored is read before anybody decides
 * anything. The website's hooks/use-pay-inputs (`useSaveNumbers`) and payroll/month/InputsDrawer.
 */

/** What stands there, as far as the window knows: nobody writes over what somebody else has typed since. */
export type Stored<Kind extends string> = Partial<Record<Kind, PayInput>>;
export const storedIn = <Kind extends string>(inputs: readonly PayInput[], kinds: readonly Kind[]): Stored<Kind> =>
  Object.fromEntries(kinds.flatMap((kind) => { const input = inputs.find((one) => one.kind === kind); return input ? [[kind, input]] : []; })) as unknown as Stored<Kind>;

/** '' for none. */
export const valueIn = (input: PayInput | undefined): string => input?.number ?? input?.amount ?? '';
/** Of two numbers as text. 0 is a number, and another thing than none. */
export const isSameNumber = (one: string, other: string): boolean => (one && other ? Number(one) === Number(other) : one === other);
/** As the server takes it: "5." is 5, and ".5" is 0.5. What is no number stays as it was typed, so that it is never taken for an empty field. */
export const sentNumber = (typed: string): string => (/^\d*\.?\d*$/.test(typed.trim()) ? sentAmount(typed) || typed.trim() : typed.trim());

/** A key for each kind. It stays while the same is sent, and is forgotten once it has done its work: typing the same again later is another thing. */
export function keyRing(newKey: () => string) {
  const keys = new Map<string, RequestKey>();
  return {
    keyFor(kind: string, payload: object): string {
      const key = requestKeyFor(keys.get(kind) ?? null, payload, newKey);
      keys.set(kind, key);
      return key.key;
    },
    forget: (kind: string): void => void keys.delete(kind),
  };
}

const INPUTS = '/payroll/inputs';
export const addInputRequest = (body: object): HrRequest => ({ path: INPUTS, body, isOne: true });
/** Asked for twice it is done once. */
export const takeOutRequest = (id: string): HrRequest => ({ method: 'DELETE', path: `${INPUTS}/${encodeURIComponent(id)}`, isOne: true });

/** What a window would send, by what is stored. */
export type Plan<Kind extends string> = {
  /** Those that are another number than the stored one, in the order in which they are sent. */
  changed: readonly Kind[];
  /** Every number of the window as it would be sent, '' for none. */
  typed: Partial<Record<Kind, string>>;
  /** What is wrong before anything is sent, by field. */
  problems: Record<string, string>;
  requestOf: (kind: Kind, keyFor: (payload: object) => string) => HrRequest;
};

export const ONE_LOST = 'No answer came for one number, so the ones after it were not sent. Save again.';
export const NOBODY_KNOWS = 'No answer came, so nobody can say what is stored. Check the connection, then save again.';
export const ONE_IS_DIFFERENT = 'The numbers were read again, and one is different now. Look at them, then save again.';
const READ_AGAIN = 'The numbers were read again. Look at them, then save again.';

/** Whether nothing stands there by now that nobody has seen: what was known, or what was typed. */
export const isAsKnown = <Kind extends string>(now: Stored<Kind>, known: Stored<Kind>, typed: Plan<Kind>['typed'], kinds: readonly Kind[]): boolean =>
  kinds.every((kind) => [valueIn(known[kind]), typed[kind] ?? valueIn(known[kind])].some((value) => isSameNumber(valueIn(now[kind]), value)));
/** Of one that is as known: whether something that was sent is stored after all, although its answer never came. */
export const hasArrived = <Kind extends string>(now: Stored<Kind>, known: Stored<Kind>, kinds: readonly Kind[]): boolean => kinds.some((kind) => !isSameNumber(valueIn(now[kind]), valueIn(known[kind])));

/** At the field of the number that was refused, wherever the sentence of the server belongs there. */
function problemOf(kind: string, error: unknown, wasRead: boolean): SaveProblem {
  const words = (window: string): SaveProblem => ({ fields: {}, window });
  const next = wasRead ? READ_AGAIN : 'Check the connection, then save again.';
  const changed = changedMeanwhile(error);
  if (changed) return words(`${changed} This was not saved. ${next}`);
  if (mayBeSaved(error)) {
    const said = saveEnd(error) !== 'UNKNOWN' ? `${describeError(error).message} ${next}` : wasRead ? `No answer came. ${READ_AGAIN}` : NOBODY_KNOWS;
    return wasRead ? words(said) : { ...words(said), mayBeSaved: true };
  }
  const { fields, window } = saveProblem(error, ['kind', 'number', 'amount', 'reason']);
  const text = fields.number ?? fields.amount ?? fields.kind;
  return { fields: { ...(fields.reason ? { reason: fields.reason } : {}), ...(text ? { [kind]: text } : {}) }, window };
}

export type TurnEnd<Kind extends string> = {
  /** Those of the changed ones that are stored now. */
  saved: Kind[];
  stored: Stored<Kind>;
  /** Nobody could read since what is stored. */
  isUnsure: boolean;
  /** Null: all of them are stored. */
  problem: SaveProblem | null;
};
/** `send`: what stands there afterwards, null once it is taken out. `read`: what is stored now, null when nobody can say. */
export async function saveInTurn<Kind extends string>({ changed, typed, stored, send, read }: Pick<Plan<Kind>, 'changed' | 'typed'> & { stored: Stored<Kind>; send: (kind: Kind) => Promise<PayInput | null>; read: () => Promise<Stored<Kind> | null> }): Promise<TurnEnd<Kind>> {
  const saved: Kind[] = [];
  let known = stored;
  for (const kind of changed) {
    try {
      known = { ...known, [kind]: (await send(kind)) ?? undefined };
      saved.push(kind);
    } catch (error) {
      const isLost = mayBeSaved(error);
      const hasToRead = isLost || saveEnd(error) === 'CHANGED';
      const now = hasToRead ? await read() : null;
      if (isLost && now && isSameNumber(valueIn(now[kind]), typed[kind] ?? '')) {
        saved.push(kind);
        const isLast = kind === changed[changed.length - 1];
        return { saved, stored: now, isUnsure: false, problem: isLast ? null : { fields: {}, window: ONE_LOST } };
      }
      return { saved, stored: now ?? known, isUnsure: hasToRead && !now, problem: problemOf(kind, error, now !== null) };
    }
  }
  return { saved, stored: known, isUnsure: false, problem: null };
}
