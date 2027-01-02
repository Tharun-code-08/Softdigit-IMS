import { needs, type RecordAction } from '@/lib/kit/actions';
import type { Standing } from '@/lib/kit/step-rules';

export type PersonChange = 'role-or-shop' | 'role' | 'shop';
/** What the server would take about this person from whoever looks at them stands in the facts themselves (`personFacts`, lib/people). */
export type PersonFacts = {
  id: string;
  name: string;
  isActive: boolean;
  /** It is not oneself, nor an Owner for somebody who is none. */
  mayManage: boolean;
  /** What can be changed, or null. */
  change: PersonChange | null;
  /** They are bound to shops, and there is more than one. */
  hasOtherShops: boolean;
  canSwitchOn: boolean;
};
export type PersonAction = 'switch-on' | 'change' | 'other-shops' | 'switch-off';

const CHANGE: Record<PersonChange, string> = { 'role-or-shop': 'Change role or shop', role: 'Change role', shop: 'Change home shop' };
/** Somebody who is no longer there can neither sign in nor be switched on. */
const standsAs = (isActive: boolean) => (person: PersonFacts | null): Standing => (person === null ? 'other' : person.isActive === isActive ? 'done' : 'open');
const GONE = 'Somebody else has taken this person out of the company.';

export const PERSON_ACTIONS: readonly RecordAction<PersonFacts, PersonAction>[] = [
  {
    id: 'switch-on',
    label: 'Switch on',
    icon: 'person-add-outline',
    when: ({ isActive, mayManage, canSwitchOn }) => !isActive && mayManage && canSwitchOn,
    may: needs('user:manage'),
    step: {
      ask: ({ name }) => ({ title: `Switch ${name} on?`, message: `${name} can sign in again. This takes a place in your plan.`, confirmLabel: 'Switch on' }),
      done: ({ name }) => `${name} is switched on`,
      stands: standsAs(true),
      other: GONE,
      isRepeatable: true,
    },
  },
  { id: 'change', label: ({ change }) => CHANGE[change ?? 'role-or-shop'], icon: 'create-outline', when: ({ change }) => change !== null, may: needs('user:manage') },
  { id: 'other-shops', label: 'Other shops', icon: 'storefront-outline', isAside: true, when: ({ hasOtherShops }) => hasOtherShops, may: needs('user:manage') },
  {
    id: 'switch-off',
    label: 'Switch off',
    icon: 'person-remove-outline',
    tone: 'danger',
    when: ({ isActive, mayManage }) => isActive && mayManage,
    may: needs('user:manage'),
    // Shutting somebody out always works.
    onEndedPlan: 'stays',
    step: {
      ask: ({ name }) => ({
        title: `Switch ${name} off?`,
        message: `${name} is signed out of this company everywhere at once, and cannot open it. What they have made stays, and their place in the plan is free. Requests of HR go to somebody else. What else waits for their approval stays with them.`,
        confirmLabel: 'Switch off',
        tone: 'danger',
      }),
      done: ({ name }) => `${name} is switched off`,
      stands: standsAs(false),
      other: GONE,
      isRepeatable: true,
    },
  },
];
