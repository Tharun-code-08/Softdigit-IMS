import type { Ionicons } from '@expo/vector-icons';
import type { StepRules } from '@/lib/kit/step-rules';

/**
 * What can be done with a document: one file for each kind, so that two changes do not meet. Each lists its actions in the order
 * of their weight, and the page of the kind draws what `actionsFor` answers (components/kit/RecordPage). A button is there only
 * when the server would take it; the server has the last word. Pure, tested in actions.test.ts.
 */

/** Who looks at the record, and what is switched on for them (hooks/use-actions). */
export type ActionContext = {
  /** The person, for steps that are not for everybody with the right, such as approving one's own count. */
  me: { id: string; role: string };
  can: (permission: string) => boolean;
  /** A module is on, in the plan and open to this person. Not known yet counts as yes: the server decides. */
  usable: (module: string) => boolean;
  /** The page of this link stands in the menus of this person (lib/apps/manifest). */
  sees: (linkId: string) => boolean;
  /** Something that an older server cannot do (lib/server-can). */
  serverCan: (name: string) => boolean;
  /** The plan has ended: nothing can be saved. */
  isReadOnly: boolean;
};

export type RecordAction<T, Id extends string = string> = {
  id: Id;
  label: string | ((record: T) => string);
  icon?: keyof typeof Ionicons.glyphMap;
  /** It takes something away. It is red, and never the main one. */
  tone?: 'danger';
  /** Useful, but never what the page is about: it stands under "More actions" also when nothing else can be done. */
  isAside?: boolean;
  /** How the record has to stand. */
  when: (record: T, now: ActionContext) => boolean;
  may: (now: ActionContext) => boolean;
  /** It saves nothing, so it stays when the plan has ended. */
  onEndedPlan?: 'stays';
  /** How it is asked about and looked up (hooks/use-step), also when a window asks for something first. Left out: it opens another page. */
  step?: StepRules<T>;
};

/** An action that is offered now, with its words for this record. */
export type OfferedAction<T, Id extends string = string> = Omit<RecordAction<T, Id>, 'label' | 'when' | 'may'> & { label: string };
export type Offered<T, Id extends string = string> = { main: OfferedAction<T, Id> | null; rest: OfferedAction<T, Id>[] };

/** The one main action, and the rest. */
export function actionsFor<T, Id extends string>(actions: readonly RecordAction<T, Id>[], record: T, now: ActionContext): Offered<T, Id> {
  const offered = actions
    .filter(({ when, may, onEndedPlan }) => (!now.isReadOnly || onEndedPlan === 'stays') && may(now) && when(record, now))
    .map(({ when: _when, may: _may, label, ...action }) => ({ ...action, label: typeof label === 'string' ? label : label(record) }));
  const main = offered.find(({ tone, isAside }) => tone !== 'danger' && !isAside) ?? null;
  return { main, rest: offered.filter((action) => action !== main) };
}

/** Without one of them, such as while a save of it has no answer yet and is asked about over the buttons. */
export const withoutAction = <T, Id extends string>({ main, rest }: Offered<T, Id>, id: Id): Offered<T, Id> => ({ main: main?.id === id ? null : main, rest: rest.filter((action) => action.id !== id) });
/** Whether this one is offered, as the main one or among the rest. */
export const isOffered = <T, Id extends string>({ main, rest }: Offered<T, Id>, id: Id): boolean => main?.id === id || rest.some((action) => action.id === id);

/** Any one of these rights. */
export const needs = (...permissions: readonly string[]) => ({ can }: ActionContext): boolean => permissions.some(can);
/** Bills, credit notes and payments: the sales side or the books. */
export const needsBills = needs('shop:write', 'billing:write');

/** As somebody who may do everything. */
const ANYBODY: ActionContext = { me: { id: '', role: '' }, can: () => true, usable: () => true, sees: () => true, serverCan: () => true, isReadOnly: false };
/** Whether a record stands so that this action applies, whoever asks: for pages that still draw their buttons by hand. */
export const appliesTo = <T, Id extends string>(actions: readonly RecordAction<T, Id>[], id: Id, record: T): boolean => actions.some((action) => action.id === id && action.when(record, ANYBODY));

/** How a document of another kind looks to this one. */
export type Linked = { status: string };
/** A bill that still counts. */
export const isLive = ({ status }: Linked): boolean => status !== 'VOID';
