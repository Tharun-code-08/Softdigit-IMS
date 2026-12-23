import { createContext, useContext } from 'react';
import type { Me } from './data/types';

export const MeContext = createContext<Me | null>(null);

/** Who is signed in, and what day it is for the company. Every HR page sits inside the provider. */
export function useMe() {
  const me = useContext(MeContext);
  if (!me) throw new Error('useMe needs HrLayout above it');
  return me;
}
