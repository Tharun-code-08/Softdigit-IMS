import { useState } from 'react';
import { StyleSheet } from 'react-native';
import { router } from 'expo-router';
import { DetailSkeleton } from '@/components/DetailSkeleton';
import { ErrorState } from '@/components/ErrorState';
import { HrTextField } from '@/components/hr/HrFields';
import { HrFormPage } from '@/components/hr/HrForm';
import { HrNoticeOnly } from '@/components/hr/HrNoticeOnly';
import { HrNoticeLanguages, HrNoticePreview } from '@/components/hr/HrNoticePreview';
import { THE_NOTICE } from '@/components/hr/HrNoticeSheets';
import { HrSection, HrText } from '@/components/hr/HrParts';
import { HrSheetText } from '@/components/hr/HrSheet';
import { showToast } from '@/components/Toast';
import { Button, EmptyState } from '@/components/ui';
import { useHrRights } from '@/hooks/use-hr-access';
import { useHrSender } from '@/hooks/use-hr-answers';
import { useHrForm } from '@/hooks/use-hr-form';
import { useHrNotice } from '@/hooks/use-hr-notice';
import { useReadOnlyPlan } from '@/hooks/use-plan';
import { getApiErrorMessage } from '@/lib/api-error';
import { NOTICE_CHANGES, saveDraftRequest } from '@/lib/hr/notice-requests';
import { editorStart, formOfNotice, isTamilField, noticeProblems, noticeText, NOTICE_WORDS, openPlaces, type NoticeForm } from '@/lib/hr/notice-text';
import type { NoticeState } from '@/lib/hr/notice-types';
import { STILL_SENDING } from '@/lib/hr/save-problem';
import { spacing } from '@/theme';

/** The draft of the next version. */
export default function HrPrivacyNoticeEditScreen() {
  return <HrNoticeOnly><Edit /></HrNoticeOnly>;
}

function Edit() {
  const { changePeople } = useHrRights();
  const readOnly = useReadOnlyPlan();
  const notice = useHrNotice();
  const [openedAt] = useState(() => Date.now());
  if (!changePeople) return <EmptyState icon="lock-closed-outline" message={NOTICE_WORDS.readOnly} />;
  if (readOnly) return <EmptyState icon="lock-closed-outline" message="Your workspace is read-only, so the notice cannot be changed." />;
  // Not with what was read before this page opened, also when it could not be read anew: that can be an older draft.
  if (notice.data && notice.dataUpdatedAt >= openedAt) return <Editor state={notice.data} />;
  return notice.isError ? <ErrorState message={getApiErrorMessage(notice.error, 'Could not load the privacy notice.')} onRetry={() => void notice.refetch()} /> : <DetailSkeleton />;
}

/**
 * It can be saved unfinished: only publishing asks for everything. When somebody else has saved a draft since this one was
 * opened, nothing is saved, and there is no "Reload": it would put this text over theirs.
 */
function Editor({ state }: { state: NoticeState }) {
  const [{ start, version }] = useState(() => editorStart(state));
  const form = useHrForm<NoticeForm>({ start: formOfNotice(start), isTakenOnce: true });
  const sender = useHrSender(NOTICE_CHANGES);
  const [isTamil, setTamil] = useState(false);
  const [isPreview, setPreview] = useState(false);
  const { values } = form;
  const open = openPlaces(values.text, values.textTamil, values.bankText, values.bankTextTamil, values.contactName, values.contactReach);

  async function save() {
    const wrong = noticeProblems(values);
    // What is marked has to be on screen.
    const marked = Object.keys(wrong);
    if (marked.length > 0) setTamil(marked.every(isTamilField));
    const isSaved = await form.submit(wrong, async () => {
      const sent = await sender.send<unknown>([THE_NOTICE], saveDraftRequest(noticeText(values), version));
      if (!sent) return STILL_SENDING;
    });
    if (!isSaved) return;
    showToast('Draft saved');
    form.leave(() => router.back());
  }

  return (
    <>
      <HrFormPage form={form} label="Save draft" onSave={() => void save()}>
        <HrText tone="muted">{NOTICE_WORDS.editor}</HrText>
        <HrNoticeLanguages isTamil={isTamil} onChange={setTamil} />
        {isTamil
          ? <HrTextField key="ta" label="The notice in Tamil, if you want to offer it" multiline style={styles.text} {...form.field('textTamil')} />
          : <HrTextField key="en" label="The notice in English" multiline style={styles.text} {...form.field('text')} />}
        {isTamil
          ? <HrTextField key="bank-ta" label="Bank text in Tamil" hint={NOTICE_WORDS.bank} multiline style={styles.bank} {...form.field('bankTextTamil')} />
          : <HrTextField key="bank-en" label="Bank text in English" hint={NOTICE_WORDS.bank} multiline style={styles.bank} {...form.field('bankText')} />}
        <HrSection title="Questions and complaints">
          <HrTextField label="Name" autoComplete="off" maxLength={150} {...form.field('contactName')} />
          <HrTextField label="Phone or email" autoComplete="off" autoCapitalize="none" maxLength={150} {...form.field('contactReach')} />
        </HrSection>
        {open.length > 0 ? <HrSheetText tone="warning">{`Still to fill in: ${open.join(', ')}`}</HrSheetText> : null}
        <Button label="Preview" icon="eye-outline" variant="ghost" size="sm" fullWidth={false} onPress={() => setPreview(true)} />
      </HrFormPage>
      {isPreview ? <HrNoticePreview title="Preview" subtitle="As people read it on the phone" notice={noticeText(values)} onClose={() => setPreview(false)} /> : null}
    </>
  );
}

const styles = StyleSheet.create({
  text: { minHeight: 280, textAlignVertical: 'top', paddingTop: spacing.md },
  bank: { minHeight: 120, textAlignVertical: 'top', paddingTop: spacing.md },
});
