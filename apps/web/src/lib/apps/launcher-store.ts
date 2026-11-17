import { create } from 'zustand';

/** Whether the app launcher is open; the header button and the sidebar's app switcher both open it. */
export const useLauncherStore = create<{ open: boolean; setOpen: (open: boolean) => void }>((set) => ({
  open: false,
  setOpen: (open) => set({ open }),
}));
