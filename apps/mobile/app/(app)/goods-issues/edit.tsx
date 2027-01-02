import { Stack, useLocalSearchParams, type Href } from 'expo-router';
import { useQueryClient } from '@tanstack/react-query';
import { CompanyFields } from '@/components/CompanyFields';
import { confirmAction } from '@/components/ConfirmSheet';
import { DetailField } from '@/components/DetailField';
import { EditGate } from '@/components/forms/EditGate';
import { IssueLines, IssueTypeFields } from '@/components/forms/IssueFields';
import { EditFooter } from '@/components/kit/EditFooter';
import { DayField, TextField } from '@/components/kit/Fields';
import { FormPage } from '@/components/kit/FormPage';
import { Section, Words } from '@/components/kit/Parts';
import { PermissionGate } from '@/components/PermissionGate';
import { Muted } from '@/components/ui';
import { useActions } from '@/hooks/use-actions';
import { useCompanyFields } from '@/hooks/use-company-fields';
import { useEditForm } from '@/hooks/use-edit-form';
import { patchGoodsIssue, readGoodsIssue, useGoodsIssue, useRefreshGoodsIssues, type GoodsIssue } from '@/hooks/use-goods-issues';
import { useSerialsOn } from '@/hooks/use-serials';
import { useShopStock } from '@/hooks/use-shop-stock';
import { companyProblems, ownBody } from '@/lib/company-fields';
import { ISSUE_LABELS, ISSUE_SAME, ISSUE_STANDS, issueEdit, issueEditProblems, issuePatch, type IssueEdit } from '@/lib/documents/issue-edit';
import { ISSUE_LINE_MARKS, placeOfIssued, reasonFor, stockWarning } from '@/lib/goods-issue-form';
import { isOffered } from '@/lib/kit/actions';
import { GOODS_ISSUE_ACTIONS, issueIsOver } from '@/lib/kit/actions/goods-issue';
import { companyToday } from '@/lib/kit/clock';
import { bothChangedText, type EditChange, type Opened } from '@/lib/kit/edit-rules';
import { joinedAnswers, storedAnswers, touchedAnswers } from '@/lib/kit/own-answers';
import { rereadRecord } from '@/lib/kit/reread';
import { hasPermission } from '@/lib/permissions';
import { giKeys } from '@/lib/query-keys';
import { useAuthStore } from '@/store/authStore';

const formOf = (id: string) => `goods-issue-edit:${id}`;
const NAMES = { items: 'lines', customFields: 'own' };

/** Changes a draft goods issue. */
export default function ChangeGoodsIssueScreen() {
  const { id = '' } = useLocalSearchParams<{ id?: string }>();
  const query = useGoodsIssue(id, { isAnew: true });
  const can = useActions(GOODS_ISSUE_ACTIONS, query.data);
  return (
    <PermissionGate permission="goods_issue:create">
      <EditGate query={query} about="this goods issue" form={formOf(id)} whyOver={issueIsOver} isOffered={isOffered(can, 'change')}>
        {(issue) => <ChangeIssue issue={issue} />}
      </EditGate>
    </PermissionGate>
  );
}

function ChangeIssue({ issue }: { issue: GoodsIssue }) {
  const { id, giNumber, shopId, shop, customFields = null } = issue;
  const queryClient = useQueryClient();
  const seesSales = hasPermission(useAuthStore((state) => state.user), 'shop:read');
  const refreshIssues = useRefreshGoodsIssues();
  const company = useCompanyFields('goods-issues');
  const hasSerials = useSerialsOn();
  const stock = useShopStock(shopId);

  const openedIssue = (now: GoodsIssue): Opened<IssueEdit> => ({ version: now.updatedAt, values: issueEdit(now, storedAnswers(now.customFields), { hasSerials }) });
  async function read(): Promise<Opened<IssueEdit>> {
    const now = await rereadRecord(queryClient, giKeys.detail(id), () => readGoodsIssue(id));
    if (!now) throw new Error('This goods issue is no longer there.');
    return openedIssue(now);
  }
  /** Only what was changed. */
  const bodyOf = ({ typed: changed, values: now, opened: before }: EditChange<IssueEdit>) => ({
    ...issuePatch(changed, now),
    ...ownBody(company.own, touchedAnswers(before.values.own, now.own), customFields),
  });

  const form = useEditForm<IssueEdit>({
    form: formOf(id),
    opened: openedIssue(issue),
    read,
    send: (change) => patchGoodsIssue(id, bodyOf(change)),
    askFirst: (clashes) => confirmAction({ title: 'Save over it?', message: `Somebody changed this goods issue while you were typing.${bothChangedText(clashes, ISSUE_LABELS)}`, confirmLabel: 'Save my changes', cancelLabel: 'Back' }),
    what: 'goods issue',
    saved: `${giNumber} changed. It is still a draft: post it to update the stock.`,
    onSaved: () => {
      refreshIssues();
      void queryClient.invalidateQueries({ queryKey: giKeys.detail(id) });
    },
    route: `/goods-issues/${id}` as Href,
    labels: ISSUE_LABELS,
    company,
    names: NAMES,
    lines: { lines: ISSUE_LINE_MARKS },
    groups: ['own'],
    placeOf: ({ lines: sent }, index) => placeOfIssued(sent, index),
    same: ISSUE_SAME,
    joins: { own: joinedAnswers },
    stands: ISSUE_STANDS,
  });
  const { values, typed, opened, locked, set } = form;

  function save() {
    const own = touchedAnswers(opened.values.own, values.own);
    void form.submit({
      ...issueEditProblems(shopId, values, typed, companyToday()),
      // The server asks for every field of the company's own at each save.
      ...companyProblems(company, 'goods-issues', bodyOf(form), { own, stored: customFields, names: NAMES }),
    });
  }
  const warning = locked || typed.lines === undefined ? null : stockWarning(values, stock.stock);

  return (
    <>
      <Stack.Screen options={{ title: `Change ${giNumber}` }} />
      <FormPage form={form} hidesKeyboard foot={<>{warning ? <Muted>{warning}</Muted> : null}<EditFooter {...form.foot} label="Save changes" onSave={save} /></>}>
        <Section>
          <DetailField label="Shop" value={shop?.shopName} />
          <Words tone="muted">To issue from another shop, delete this draft and make a new one.</Words>
        </Section>
        <IssueTypeFields
          issueType={{ ...form.field('issueType'), onChange: (issueType) => set((now) => ({ issueType, otherReason: reasonFor(issueType, now.otherReason) })) }}
          otherReason={form.field('otherReason')}
          seesSales={seesSales}
        />
        <DayField label="Issue date" {...form.field('giDate')} max={companyToday()} />
        <TextField label="Remarks" multiline hint="A sales order, a storage area and batches stand here as words." {...form.field('remarks')} />
        <IssueLines
          lines={values.lines}
          shopId={shopId}
          stock={stock}
          error={form.field('lines').error}
          errorsOf={form.lineErrors('lines')}
          locked={locked}
          hasBatches={false}
          onLines={(change) => set((now) => ({ lines: change(now.lines) }))}
        />
        <CompanyFields own={company.own} value={values.own} stored={customFields} onChange={(own) => set({ own })} errors={form.groupErrors('own')} disabled={locked} />
      </FormPage>
    </>
  );
}
