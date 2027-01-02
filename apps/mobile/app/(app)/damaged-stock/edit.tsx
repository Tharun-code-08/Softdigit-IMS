import { Stack, useLocalSearchParams, type Href } from 'expo-router';
import { useQueryClient } from '@tanstack/react-query';
import { confirmAction } from '@/components/ConfirmSheet';
import { DetailField } from '@/components/DetailField';
import { DamageFields } from '@/components/forms/DamageFields';
import { EditGate } from '@/components/forms/EditGate';
import { EditFooter } from '@/components/kit/EditFooter';
import { FormPage } from '@/components/kit/FormPage';
import { Section, Words } from '@/components/kit/Parts';
import { PermissionGate } from '@/components/PermissionGate';
import { useActions } from '@/hooks/use-actions';
import { damageKeys, patchDamagedStock, readDamagedStock, useDamagedStock, useRefreshDamagedStock, type DamagedStock } from '@/hooks/use-damaged-stock';
import { useEditForm } from '@/hooks/use-edit-form';
import { useSerialsOn } from '@/hooks/use-serials';
import { DAMAGE_LABELS, DAMAGE_SAME, DAMAGE_STANDS, damageEdit, damageEditProblems, damagePatch, type DamageEdit } from '@/lib/documents/damage-edit';
import { formatDate } from '@/lib/format';
import { isOffered } from '@/lib/kit/actions';
import { DAMAGE_REPORT_ACTIONS, damageIsOver } from '@/lib/kit/actions/damage-report';
import { bothChangedText, type Opened } from '@/lib/kit/edit-rules';
import { rereadRecord } from '@/lib/kit/reread';

const formOf = (id: string) => `damage-edit:${id}`;
const openedReport = (report: DamagedStock): Opened<DamageEdit> => ({ version: report.updatedAt ?? '', values: damageEdit(report) });

/** Changes a draft damage report. */
export default function ChangeDamageReportScreen() {
  const { id = '' } = useLocalSearchParams<{ id?: string }>();
  const query = useDamagedStock(id, { isAnew: true });
  const can = useActions(DAMAGE_REPORT_ACTIONS, query.data);
  return (
    <PermissionGate permission="damage:create">
      <EditGate query={query} about="this damage report" form={formOf(id)} whyOver={damageIsOver} isOffered={isOffered(can, 'change')}>
        {(report) => <ChangeReport report={report} />}
      </EditGate>
    </PermissionGate>
  );
}

function ChangeReport({ report }: { report: DamagedStock }) {
  const { id, damageNumber, shopId, shop, damageDate } = report;
  const queryClient = useQueryClient();
  const refreshReports = useRefreshDamagedStock();
  const serialsOn = useSerialsOn();
  async function read(): Promise<Opened<DamageEdit>> {
    const now = await rereadRecord(queryClient, damageKeys.detail(id), () => readDamagedStock(id));
    if (!now) throw new Error('This damage report is no longer there.');
    return openedReport(now);
  }

  const form = useEditForm<DamageEdit>({
    form: formOf(id),
    opened: openedReport(report),
    read,
    send: ({ typed, values }) => patchDamagedStock(id, damagePatch(typed, values)),
    askFirst: (clashes) => confirmAction({ title: 'Save over it?', message: `Somebody changed this damage report while you were typing.${bothChangedText(clashes, DAMAGE_LABELS)}`, confirmLabel: 'Save my changes', cancelLabel: 'Back' }),
    what: 'damage report',
    saved: `${damageNumber} changed. It is still a draft: post it to take the goods out of stock.`,
    onSaved: () => {
      refreshReports();
      void queryClient.invalidateQueries({ queryKey: damageKeys.detail(id) });
    },
    route: `/damaged-stock/${id}` as Href,
    labels: DAMAGE_LABELS,
    names: { productId: 'product', damagedQuantity: 'quantity', serialNumbers: 'serials' },
    same: DAMAGE_SAME,
    stands: DAMAGE_STANDS,
  });
  const { values, typed, locked, set, field } = form;

  return (
    <>
      <Stack.Screen options={{ title: `Change ${damageNumber}` }} />
      <FormPage form={form} hidesKeyboard foot={<EditFooter {...form.foot} label="Save changes" onSave={() => void form.submit(damageEditProblems(shopId, values, typed, serialsOn))} />}>
        <Section>
          <DetailField label="Shop" value={shop?.shopName} />
          <DetailField label="Date" value={formatDate(damageDate)} />
          <Words tone="muted">To report damage in another shop, make a new report and delete this one.</Words>
        </Section>
        <DamageFields
          shopId={shopId}
          product={field('product')}
          quantity={field('quantity')}
          serials={field('serials')}
          reason={field('reason')}
          otherReason={field('otherReason')}
          remarks={field('remarks')}
          locked={locked}
          onGoods={(goods) => set(goods)}
        />
      </FormPage>
    </>
  );
}
