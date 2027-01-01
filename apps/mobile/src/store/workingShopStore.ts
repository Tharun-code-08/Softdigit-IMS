import { create } from 'zustand';
import type { ShopChoice } from '@/lib/working-shop';
import type { AuthUser } from '@/store/authStore';

type Person = Pick<AuthUser, 'id' | 'companyId'> | null | undefined;

/** Whose choice it is: it is another one in each company. The person stands last, as in all that is kept for them. */
export const choiceOwner = (user: NonNullable<Person>): string => `${user.companyId ?? 'none'}:${user.id}`;

type WorkingShopState = {
  /**
   * By owner (`choiceOwner`). That of the company a person goes to is read before its session is there, and the pages of the other one still
   * ask for theirs then.
   */
  choices: Readonly<Record<string, ShopChoice | null>>;
  /** lib/working-shop-storage also writes it to the phone. */
  set: (owner: string, choice: ShopChoice | null) => void;
  clear: () => void;
};

/** The shop that somebody works in, in memory (rules in lib/working-shop). Free of native imports, as the request client reads it. */
export const useWorkingShopStore = create<WorkingShopState>((set) => ({
  choices: {},
  set: (owner, choice) => set(({ choices }) => ({ choices: { ...choices, [owner]: choice } })),
  clear: () => set({ choices: {} }),
}));

/** The choice of this person in the company that is open, and never that of another one. */
export const choiceOf = ({ choices }: Pick<WorkingShopState, 'choices'>, user: Person): ShopChoice | null => (user ? (choices[choiceOwner(user)] ?? null) : null);
export const currentChoice = (user: Person): ShopChoice | null => choiceOf(useWorkingShopStore.getState(), user);
