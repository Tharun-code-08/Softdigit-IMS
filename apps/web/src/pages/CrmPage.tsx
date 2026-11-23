import { useSearchParams } from 'react-router-dom';
import { AppLayout } from '@/components/AppLayout';
import { CrmReports } from '@/components/crm/CrmReports';
import { CrmTreeSection } from '@/components/crm/CrmTreeSection';
import { PageHeader } from '@/components/shared/page-header';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { useUsers } from '@/hooks/use-users';
import { hasPermission } from '@/lib/permissions';
import { useAuthStore } from '@/store/authStore';

const TABS = ['groups', 'territories', 'sales-persons', 'reports'] as const;
type Tab = (typeof TABS)[number];

/**
 * B2.2b: customer groups, territories and sales persons. Changing them needs shop:write (as
 * customers); listing users for a sales person needs user:manage.
 */
export function CrmPage() {
  const user = useAuthStore((s) => s.user);
  const canEdit = hasPermission(user, 'shop:write');
  const canListUsers = hasPermission(user, 'user:manage');
  const canReport = hasPermission(user, 'report:view');
  const { data: users = [] } = useUsers(canListUsers);
  const [params, setParams] = useSearchParams();
  const tab: Tab = (TABS as readonly string[]).includes(params.get('tab') ?? '') ? (params.get('tab') as Tab) : 'groups';
  return (
    <AppLayout active="Customer groups">
      <div className="space-y-6">
        <PageHeader title="Customer groups" description="Group customers, split them by territory, and name the sales person who looks after each" />
        <Tabs
          value={tab}
          onValueChange={(value) =>
            setParams(
              (p) => {
                const next = new URLSearchParams(p);
                if (value === 'groups') next.delete('tab');
                else next.set('tab', value);
                return next;
              },
              { replace: true },
            )
          }
        >
          <TabsList>
            <TabsTrigger value="groups">Customer groups</TabsTrigger>
            <TabsTrigger value="territories">Territories</TabsTrigger>
            <TabsTrigger value="sales-persons">Sales persons</TabsTrigger>
            {canReport ? <TabsTrigger value="reports">Reports</TabsTrigger> : null}
          </TabsList>
          <TabsContent value="groups" className="pt-4">
            <p className="mb-4 text-sm text-muted-foreground">Price lists and pricing rules can be set for a group; they reach the groups inside it too.</p>
            <CrmTreeSection kind="customer-groups" canEdit={canEdit} />
          </TabsContent>
          <TabsContent value="territories" className="pt-4">
            <CrmTreeSection kind="territories" canEdit={canEdit} />
          </TabsContent>
          <TabsContent value="sales-persons" className="pt-4">
            <p className="mb-4 text-sm text-muted-foreground">New sales orders and invoices credit the customer’s sales person.</p>
            <CrmTreeSection kind="sales-persons" canEdit={canEdit} users={users} />
          </TabsContent>
          {canReport ? (
            <TabsContent value="reports" className="pt-4">
              <CrmReports />
            </TabsContent>
          ) : null}
        </Tabs>
      </div>
    </AppLayout>
  );
}

export default CrmPage;
