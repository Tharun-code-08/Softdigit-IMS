import { Navigate, Route, Routes } from 'react-router-dom';
import { SupportConversationPage } from './pages/support/SupportConversationPage';
import { SupportInboxPage } from './pages/support/SupportInboxPage';
import { SupportHelpPage } from './pages/support/SupportHelpPage';
import { SupportMetricsPage } from './pages/support/SupportMetricsPage';
import { OverviewPage } from './pages/overview/OverviewPage';
import { HealthPage } from './pages/overview/HealthPage';
import { PlatformAuditPage } from './pages/audit/PlatformAuditPage';
import { RevenuePage } from './pages/billing/RevenuePage';
import { InvoiceRegisterPage } from './pages/billing/InvoiceRegisterPage';
import { TenantBillingPage } from './pages/billing/TenantBillingPage';
import { TenantLifecyclePage } from './pages/billing/TenantLifecyclePage';
import { Layout } from '@/components/Layout';
import { RequirePlatformAdmin } from '@/components/RequirePlatformAdmin';
import { TenantLayout } from '@/components/TenantLayout';
import { AccessDeniedPage } from '@/pages/AccessDeniedPage';
import { EffectivePage } from '@/pages/config/EffectivePage';
import { CustomFieldsPage } from '@/pages/config/CustomFieldsPage';
import { ModulesPage } from '@/pages/config/ModulesPage';
import { PublishPage } from '@/pages/config/PublishPage';
import { TemplatesPage } from '@/pages/config/TemplatesPage';
import { VersionsPage } from '@/pages/config/VersionsPage';
import { AuditPage } from '@/pages/config/AuditPage';
import { LoginPage } from '@/pages/LoginPage';
import { TenantDetailPage } from '@/pages/TenantDetailPage';
import { TenantsPage } from '@/pages/TenantsPage';
import { UsagePage } from '@/pages/UsagePage';
import { NoisyTenantsPage } from '@/pages/NoisyTenantsPage';
import { EmailPreviewsPage } from '@/pages/EmailPreviewsPage';
import { ApprovalChainPage, PolicyRulesPage } from '@/pages/WorkflowPolicyPage';
import { FeatureFlagsPage } from '@/pages/FeatureFlagsPage';
import { AiAllowancePage } from '@/pages/AiAllowancePage';
import { AssistantFeedbackPage } from '@/pages/AssistantFeedbackPage';
import { AiCommandCenterPage } from './pages/ai/AiCommandCenterPage';
import { NotFoundPage } from '@/pages/NotFoundPage';
import { IncidentDetailPage } from '@/pages/incidents/IncidentDetailPage';
import { IncidentsPage } from '@/pages/incidents/IncidentsPage';
import { MaintenancePage } from '@/pages/incidents/MaintenancePage';
import { SecurityCenterPage } from '@/pages/security/SecurityCenterPage';
import { AlertsPage } from '@/pages/operations/AlertsPage';
import { QueuesPage } from '@/pages/operations/QueuesPage';
import { SystemHealthPage } from '@/pages/operations/SystemHealthPage';
import { TracePage } from '@/pages/operations/TracePage';
import { SchedulesPage } from '@/pages/operations/SchedulesPage';
import { ReleasesPage } from '@/pages/operations/ReleasesPage';
import { FeatureRegistryPage } from '@/pages/config/FeatureRegistryPage';
import { TenantLimitsPage } from '@/pages/config/TenantLimitsPage';
import { PlansPage } from '@/pages/billing/PlansPage';
import { TenantPlanFeaturesPage } from '@/pages/billing/TenantPlanFeaturesPage';
import { TenantWorkflowsPage } from '@/pages/config/TenantWorkflowsPage';
import { DeliveriesPage, SuppressionsPage, WorkspaceMailPage } from '@/pages/communications/CommunicationsPages';
import { AutomatedEmailsPage, CampaignPage, CampaignsPage, NewCampaignPage } from '@/pages/communications/MarketingPages';
import { NoReplyMailPage } from '@/pages/communications/NoReplyMailPage';
import { PeoplePage, PersonPage } from '@/pages/communications/PeoplePage';
import { SupportAccessPage } from '@/pages/support-access/SupportAccessPage';
import { SupportSessionPage } from '@/pages/support-access/SupportSessionPage';
import { UserDetailPage } from '@/pages/users/UserDetailPage';
import { UsersPage } from '@/pages/users/UsersPage';
import { CouponsPage } from './pages/billing/CouponsPage';
import { PricingSwitchoverPage } from './pages/billing/PricingSwitchoverPage';
import { TenantEnterprisePage } from './pages/billing/TenantEnterprisePage';
import { LeadsPage } from './pages/leads/LeadsPage';
import { NumberRequestsPage } from './pages/number-requests/NumberRequestsPage';
import { AccountDeletionsPage } from './pages/account-deletions/AccountDeletionsPage';
import { CrmSetupPage } from './pages/crm/CrmSetupPage';

export function App() {
  return (
    <Routes>
      <Route path="/login" element={<LoginPage />} />
      <Route path="/access-denied" element={<AccessDeniedPage />} />
      <Route path="/" element={<Navigate to="/overview" replace />} />
      <Route element={<RequirePlatformAdmin />}>
        <Route element={<Layout />}>
          <Route path="/overview" element={<OverviewPage />} />
          <Route path="/health" element={<HealthPage />} />
          <Route path="/tenants" element={<TenantsPage />} />
          <Route path="/audit" element={<PlatformAuditPage />} />
          <Route path="/security" element={<SecurityCenterPage />} />
          <Route path="/incidents" element={<IncidentsPage />} />
          <Route path="/incidents/:incidentId" element={<IncidentDetailPage />} />
          <Route path="/maintenance" element={<MaintenancePage />} />
          <Route path="/revenue" element={<RevenuePage />} />
          <Route path="/invoice-register" element={<InvoiceRegisterPage />} />
          <Route path="/usage" element={<NoisyTenantsPage />} />
          <Route path="/emails" element={<EmailPreviewsPage />} />
          <Route path="/operations" element={<SystemHealthPage />} />
          <Route path="/operations/queues" element={<QueuesPage />} />
          <Route path="/operations/alerts" element={<AlertsPage />} />
          <Route path="/operations/trace" element={<TracePage />} />
          <Route path="/operations/schedules" element={<SchedulesPage />} />
          <Route path="/operations/releases" element={<ReleasesPage />} />
          <Route path="/feature-flags" element={<FeatureRegistryPage />} />
          <Route path="/communications/no-reply" element={<NoReplyMailPage />} />
          <Route path="/communications/people" element={<PeoplePage />} />
          <Route path="/communications/people/:email" element={<PersonPage />} />
          <Route path="/communications/deliveries" element={<DeliveriesPage />} />
          <Route path="/communications/suppressions" element={<SuppressionsPage />} />
          <Route path="/communications/workspace-mail" element={<WorkspaceMailPage />} />
          <Route path="/communications/campaigns" element={<CampaignsPage />} />
          <Route path="/communications/campaigns/new" element={<NewCampaignPage />} />
          <Route path="/communications/campaigns/:id" element={<CampaignPage />} />
          <Route path="/communications/automated" element={<AutomatedEmailsPage />} />
          <Route path="/ai" element={<AiCommandCenterPage />} />
          <Route path="/assistant-feedback" element={<AssistantFeedbackPage />} />
          <Route path="/support" element={<SupportInboxPage />} />
          <Route path="/support/help" element={<SupportHelpPage />} />
          <Route path="/support/metrics" element={<SupportMetricsPage />} />
          <Route path="/support/:id" element={<SupportConversationPage />} />
          <Route path="/users" element={<UsersPage />} />
          <Route path="/users/:userId" element={<UserDetailPage />} />
          <Route path="/support-access" element={<SupportAccessPage />} />
          <Route path="/support-access/:id" element={<SupportSessionPage />} />
          <Route path="/plans" element={<PlansPage />} />
          <Route path="/coupons" element={<CouponsPage />} />
          <Route path="/pricing-switchover" element={<PricingSwitchoverPage />} />
          <Route path="/leads" element={<LeadsPage />} />
          <Route path="/number-requests" element={<NumberRequestsPage />} />
          <Route path="/account-deletions" element={<AccountDeletionsPage />} />
          <Route path="/tenants/:companyId" element={<TenantLayout />}>
            <Route index element={<TenantDetailPage />} />
            <Route path="modules" element={<ModulesPage />} />
            <Route path="custom-fields" element={<CustomFieldsPage />} />
            <Route path="templates" element={<TemplatesPage />} />
            <Route path="crm" element={<CrmSetupPage />} />
            <Route path="publish" element={<PublishPage />} />
            <Route path="versions" element={<VersionsPage />} />
            <Route path="audit" element={<AuditPage />} />
            <Route path="effective" element={<EffectivePage />} />
            <Route path="usage" element={<UsagePage />} />
            <Route path="limits" element={<TenantLimitsPage />} />
            <Route path="workflows" element={<TenantWorkflowsPage />} />
            <Route path="approval-chain" element={<ApprovalChainPage />} />
            <Route path="policies" element={<PolicyRulesPage />} />
            <Route path="features" element={<FeatureFlagsPage />} />
            <Route path="ai-allowance" element={<AiAllowancePage />} />
            <Route path="billing" element={<TenantBillingPage />} />
            <Route path="plan-features" element={<TenantPlanFeaturesPage />} />
            <Route path="enterprise" element={<TenantEnterprisePage />} />
            <Route path="lifecycle" element={<TenantLifecyclePage />} />
            <Route path="people" element={<UsersPage />} />
            <Route path="support-access" element={<SupportAccessPage />} />
          </Route>
          <Route path="*" element={<NotFoundPage />} />
        </Route>
      </Route>
    </Routes>
  );
}
