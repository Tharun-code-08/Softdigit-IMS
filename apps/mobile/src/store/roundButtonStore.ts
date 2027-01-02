import { create } from 'zustand';
import type { RoundButton } from '@/lib/bottom-room';

/** Whether the round button of Ask AI stands over the page in front, for the messages that lie beside it (lib/bottom-room). Only the button itself says so. */
export const useRoundButtonStore = create<RoundButton>(() => ({ isShown: false, isOverTabs: false }));
