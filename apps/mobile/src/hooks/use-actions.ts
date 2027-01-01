import { useMemo } from 'react';
import { useLinkFilter } from '@/hooks/use-apps';
import { useMobileConfig } from '@/hooks/use-mobile-config';
import { useReadOnlyPlan } from '@/hooks/use-plan';
import { PHONE_APPS } from '@/lib/apps/manifest';
import { actionsFor, type ActionContext, type Offered, type RecordAction } from '@/lib/kit/actions';
import { hasPermission } from '@/lib/permissions';
import { serverCan } from '@/lib/server-can';
import { useAuthStore } from '@/store/authStore';

/** Who looks at a record, and what is switched on for them: for the rules in lib/kit/actions. */
export function useActionContext(): ActionContext {
  const user = useAuthStore((state) => state.user);
  const config = useMobileConfig({ passive: true }).data;
  const isReadOnly = useReadOnlyPlan();
  const isVisible = useLinkFilter();
  return useMemo(() => ({
    me: { id: user?.id ?? '', role: user?.role ?? '' },
    can: (permission) => hasPermission(user, permission),
    usable: (module) => config?.modules?.[module]?.usable !== false,
    sees: (linkId) => PHONE_APPS.some((app) => app.sections.some((section) => section.links.some((link) => link.id === linkId && isVisible(link)))),
    serverCan: (name) => serverCan(config, name),
    isReadOnly,
  }), [user, config, isReadOnly, isVisible]);
}

/** What can be done with a record now: `const actions = useActions(SALES_ORDER_ACTIONS, order)`. Nothing while it is not there. */
export function useActions<T extends object, Id extends string>(actions: readonly RecordAction<T, Id>[], record: T | null | undefined): Offered<T, Id> {
  const now = useActionContext();
  return useMemo(() => (record ? actionsFor(actions, record, now) : { main: null, rest: [] }), [actions, record, now]);
}
