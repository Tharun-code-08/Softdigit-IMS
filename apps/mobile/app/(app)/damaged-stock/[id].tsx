import { useLocalSearchParams } from 'expo-router';
import { useQueryClient } from '@tanstack/react-query';
import { AuditInfo } from '@/components/AuditInfo';
import { DetailField } from '@/components/DetailField';
import { Section } from '@/components/kit/Parts';
import { RecordPage } from '@/components/kit/RecordPage';
import { PermissionGate } from '@/components/PermissionGate';
import { useActions } from '@/hooks/use-actions';
import { damageKeys, readDamagedStock, useDamagedStock, useRefreshDamagedStock, writeOffDamagedStock, type DamagedStock } from '@/hooks/use-damaged-stock';
import { useStep } from '@/hooks/use-step';
import { formatDate, instantText } from '@/lib/format';
import { DAMAGE_REPORT_ACTIONS } from '@/lib/kit/actions/damage-report';
import { documentStatus } from '@/lib/kit/document-status';
import { rereadRecord } from '@/lib/kit/reread';

/** One damage report. Posting it takes the goods out of stock, once. */
export default function DamagedStockReportScreen() {
  const { id = '' } = useLocalSearchParams<{ id: string }>();
  const queryClient = useQueryClient();
  const query = useDamagedStock(id);
  const refreshReports = useRefreshDamagedStock();
  const step = useStep<DamagedStock>({ record: query.data, reread: () => rereadRecord(queryClient, damageKeys.detail(id), () => readDamagedStock(id)), onChanged: refreshReports });
  const actions = useActions(DAMAGE_REPORT_ACTIONS, query.data);

  return (
    <PermissionGate permission="damage:read">
      <RecordPage
        query={query}
        about="this damage report"
        record={{ kind: 'damage-report', id }}
        head={({ damageNumber, status, product, damagedQuantity }) => ({ title: damageNumber, statuses: [documentStatus('damage-report', status)], who: product?.description, amount: `${damagedQuantity} ${product?.uom ?? ''}`.trim() })}
        actions={actions}
        onAction={({ id: action, step: rules }, report) => {
          if (rules) void step.take(report, { id: action, rules, send: (headers) => writeOffDamagedStock(report.id, headers) });
        }}
        step={step}
      >
        {({ product, reason, shop, damageDate, postedAt, remarks, serialNumbers, createdAt, updatedAt }) => (
          <>
            <Section>
              <DetailField label="Product code" value={product?.productCode} />
              <DetailField label="Reason" value={reason} />
              <DetailField label="Shop" value={shop?.shopName} />
              <DetailField label="Date" value={formatDate(damageDate)} />
              {serialNumbers.length > 0 ? <DetailField label="Serial numbers" value={serialNumbers.join(', ')} /> : null}
              {postedAt ? <DetailField label="Posted" value={instantText(postedAt)} /> : null}
              {remarks ? <DetailField label="Remarks" value={remarks} /> : null}
            </Section>
            <AuditInfo createdAt={createdAt} updatedAt={updatedAt} />
          </>
        )}
      </RecordPage>
    </PermissionGate>
  );
}
