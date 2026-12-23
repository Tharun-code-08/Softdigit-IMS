import { useSearchParams } from 'react-router-dom';
import { AppLayout } from '@/components/AppLayout';
import { PageHeader } from '@/components/shared';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { ComponentsTab } from './payroll/ComponentsTab';
import { RunsTab } from './payroll/RunsTab';
import { StructuresTab } from './payroll/StructuresTab';

const TABS = ['runs', 'structures', 'components'];

export function PayrollPage() {
  const [params, setParams] = useSearchParams();
  const named = params.get('tab') ?? '';
  // `/hr/payroll?employee=<id>` is how other screens open one person's pay.
  const tab = TABS.includes(named) ? named : params.has('employee') ? 'structures' : 'runs';

  return (
    <AppLayout>
      <div className="workspace-page space-y-4 p-4 max-md:p-0 sm:p-6">
        <PageHeader
          title="Payroll"
          description="Pay structures, the salary components they are made of, and the monthly runs that pay them."
        />
        <Tabs value={tab} onValueChange={(next) => setParams({ tab: next }, { replace: true })}>
          <TabsList>
            <TabsTrigger value="runs">Runs</TabsTrigger>
            <TabsTrigger value="structures">Pay structures</TabsTrigger>
            <TabsTrigger value="components">Components</TabsTrigger>
          </TabsList>
          <TabsContent value="runs"><RunsTab /></TabsContent>
          <TabsContent value="structures"><StructuresTab /></TabsContent>
          <TabsContent value="components"><ComponentsTab /></TabsContent>
        </Tabs>
      </div>
    </AppLayout>
  );
}

export default PayrollPage;
