import { useLocalSearchParams } from 'expo-router';
import { useQueryClient } from '@tanstack/react-query';
import { AuditInfo } from '@/components/AuditInfo';
import { CompanyFieldValues } from '@/components/CompanyFieldValues';
import { DetailField } from '@/components/DetailField';
import { Item, Section, Words } from '@/components/kit/Parts';
import { RecordPage } from '@/components/kit/RecordPage';
import { PermissionGate } from '@/components/PermissionGate';
import { useActions } from '@/hooks/use-actions';
import { useCompanyFields } from '@/hooks/use-company-fields';
import { postGoodsIssue, readGoodsIssue, useGoodsIssue, useRefreshGoodsIssues, type GoodsIssue } from '@/hooks/use-goods-issues';
import { useStep } from '@/hooks/use-step';
import { formatDate, instantText } from '@/lib/format';
import { GOODS_ISSUE_ACTIONS } from '@/lib/kit/actions/goods-issue';
import { documentStatus } from '@/lib/kit/document-status';
import { paperOf } from '@/lib/kit/hand-over';
import { rereadRecord } from '@/lib/kit/reread';
import { hasPermission } from '@/lib/permissions';
import { giKeys } from '@/lib/query-keys';
import { useAuthStore } from '@/store/authStore';

/** One goods issue, which is posted once. */
export default function GoodsIssueScreen() {
  const { id = '' } = useLocalSearchParams<{ id: string }>();
  const user = useAuthStore((s) => s.user);
  const queryClient = useQueryClient();
  const query = useGoodsIssue(id);
  const company = useCompanyFields('goods-issues');
  const refreshIssues = useRefreshGoodsIssues();
  const step = useStep<GoodsIssue>({ record: query.data, reread: () => rereadRecord(queryClient, giKeys.detail(id), () => readGoodsIssue(id)), onChanged: refreshIssues });
  const actions = useActions(GOODS_ISSUE_ACTIONS, query.data);

  return (
    <PermissionGate permission="goods_issue:read">
      <RecordPage
        query={query}
        about="this goods issue"
        record={{ kind: 'goods-issue', id }}
        head={({ giNumber, status, issueReason }) => ({ title: giNumber, statuses: [documentStatus('goods-issue', status)], who: issueReason })}
        actions={actions}
        onAction={({ id: action, step: rules }, issue) => {
          if (rules) void step.take(issue, { id: action, rules, send: (headers) => postGoodsIssue(issue.id, headers) });
        }}
        step={step}
        handOver={({ id: documentId, giNumber: number, status, updatedAt }) => ({ paper: paperOf('goods-issue', { id: documentId, number, status, version: updatedAt }, (permission) => hasPermission(user, permission)) })}
      >
        {({ giDate, shop, otherReason, remarks, postedAt, items, customFields, createdAt, updatedAt }) => (
          <>
            <Section>
              <DetailField label="Issue date" value={formatDate(giDate)} />
              <DetailField label="Shop" value={shop?.shopName} />
              {otherReason ? <DetailField label="Reason" value={otherReason} /> : null}
              {remarks ? <DetailField label="Remarks" value={remarks} /> : null}
              {postedAt ? <DetailField label="Posted" value={instantText(postedAt)} /> : null}
            </Section>
            <Section title={`Lines (${items.length})`}>
              {items.map(({ id: lineId, product, quantity, uom }, index) => (
                <Item key={lineId} first={index === 0}>
                  <Words tone="strong">{product?.description ?? 'Item'}</Words>
                  <Words tone="muted">{[product?.productCode, `${quantity} ${uom}`].filter(Boolean).join(' · ')}</Words>
                </Item>
              ))}
            </Section>
            <CompanyFieldValues own={company.own} stored={customFields} />
            <AuditInfo createdAt={createdAt} updatedAt={updatedAt} />
          </>
        )}
      </RecordPage>
    </PermissionGate>
  );
}
