import { router, useLocalSearchParams, type Href } from 'expo-router';
import { useQueryClient } from '@tanstack/react-query';
import { AuditInfo } from '@/components/AuditInfo';
import { CompanyFieldValues } from '@/components/CompanyFieldValues';
import { DetailField } from '@/components/DetailField';
import { Item, Section, Words } from '@/components/kit/Parts';
import { RecordPage } from '@/components/kit/RecordPage';
import { PermissionGate } from '@/components/PermissionGate';
import { useActions } from '@/hooks/use-actions';
import { useCompanyFields } from '@/hooks/use-company-fields';
import { deleteGoodsIssue, postGoodsIssue, readGoodsIssue, useGoodsIssue, useRefreshGoodsIssues, type GoodsIssue } from '@/hooks/use-goods-issues';
import { useStep } from '@/hooks/use-step';
import { formatDate, instantText } from '@/lib/format';
import { issueTypeText } from '@/lib/goods-issue-form';
import type { OfferedAction } from '@/lib/kit/actions';
import { GOODS_ISSUE_ACTIONS, type GoodsIssueAction } from '@/lib/kit/actions/goods-issue';
import { documentStatus } from '@/lib/kit/document-status';
import { paperOf } from '@/lib/kit/hand-over';
import { rereadRecord } from '@/lib/kit/reread';
import { hasPermission } from '@/lib/permissions';
import { giKeys } from '@/lib/query-keys';
import { useAuthStore } from '@/store/authStore';

/** One goods issue: post it once, and change or delete it while it is a draft. */
export default function GoodsIssueScreen() {
  const { id = '' } = useLocalSearchParams<{ id: string }>();
  const user = useAuthStore((s) => s.user);
  const queryClient = useQueryClient();
  const query = useGoodsIssue(id);
  const company = useCompanyFields('goods-issues');
  const refreshIssues = useRefreshGoodsIssues();
  const step = useStep<GoodsIssue>({ record: query.data, reread: () => rereadRecord(queryClient, giKeys.detail(id), () => readGoodsIssue(id)), onChanged: refreshIssues });
  const actions = useActions(GOODS_ISSUE_ACTIONS, query.data);

  function leave(_result: unknown, isHere: boolean) {
    if (!isHere) return;
    if (router.canGoBack()) router.back();
    else router.replace('/goods-issues' as Href);
  }
  function onAction({ id: action, step: rules }: OfferedAction<GoodsIssue, GoodsIssueAction>, issue: GoodsIssue) {
    if (action === 'change') return router.push(`/goods-issues/edit?id=${issue.id}` as Href);
    if (!rules) return;
    if (action === 'delete') void step.take(issue, { id: action, rules, send: (headers) => deleteGoodsIssue(issue.id, headers), onDone: leave });
    else void step.take(issue, { id: action, rules, send: (headers) => postGoodsIssue(issue.id, headers) });
  }

  return (
    <PermissionGate permission="goods_issue:read">
      <RecordPage
        query={query}
        about="this goods issue"
        record={{ kind: 'goods-issue', id }}
        head={({ giNumber, status, issueReason }) => ({ title: giNumber, statuses: [documentStatus('goods-issue', status)], who: issueTypeText(issueReason) })}
        actions={actions}
        onAction={onAction}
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
            <Section title={`Items (${items.length})`}>
              {items.map(({ id: lineId, product, quantity, uom, serialNumbers }, index) => (
                <Item key={lineId} first={index === 0}>
                  <Words tone="strong">{product?.description ?? 'Item'}</Words>
                  <Words tone="muted">{[product?.productCode, `${quantity} ${uom}`].filter(Boolean).join(' · ')}</Words>
                  {serialNumbers.length > 0 ? <Words tone="muted">{`Serial numbers: ${serialNumbers.join(', ')}`}</Words> : null}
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
