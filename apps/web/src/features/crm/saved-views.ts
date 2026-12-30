import { useQueryClient } from '@tanstack/react-query';
import { api } from '@/api/client';
import type { MeUserPreferences } from '@/api/me-config';
import { useMeConfig } from '@/hooks/use-me-config';
import { useAuthStore } from '@/store/authStore';

/** The preference scope of the lead list. */
const SCOPE = 'crm';
export const MOST_VIEWS = 20;
export type SavedView = NonNullable<MeUserPreferences['savedViews']>[number];

function put(preferences: MeUserPreferences) {
  const { meConfig, setMeConfig } = useAuthStore.getState();
  if (meConfig) setMeConfig({ ...meConfig, data: { ...meConfig.data, preferences: { ...meConfig.data.preferences, [SCOPE]: preferences } } });
}

/** This person's own named filters of the lead list, kept with their account. */
export function useSavedViews() {
  const config = useMeConfig();
  const qc = useQueryClient();
  const before: MeUserPreferences = config?.preferences?.[SCOPE] ?? {};
  const views = before.savedViews ?? [];

  /** Shows the change at once and takes it back when the server refuses it. */
  const save = async (next: SavedView[]) => {
    const preferences = { ...before, savedViews: next };
    put(preferences);
    try {
      await api.put(`/me/preferences/${SCOPE}`, preferences);
    } catch (error) {
      put(before);
      throw error;
    }
    void qc.invalidateQueries({ queryKey: ['me-config'] });
  };

  return {
    views,
    /** Until the account's settings are read, saving would write over the views it does not know. */
    ready: config !== null,
    add: (view: SavedView) => save([...views.filter((one) => one.name !== view.name), view]),
    remove: (name: string) => save(views.filter((one) => one.name !== name)),
  };
}
