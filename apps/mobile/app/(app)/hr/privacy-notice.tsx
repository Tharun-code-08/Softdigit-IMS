import { useState } from 'react';
import { RefreshControl, ScrollView, StyleSheet } from 'react-native';
import { router, type Href } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { DetailField } from '@/components/DetailField';
import { DetailSkeleton } from '@/components/DetailSkeleton';
import { ErrorState } from '@/components/ErrorState';
import { FilterChips } from '@/components/FilterChips';
import { HrList } from '@/components/hr/HrList';
import { HrNoticeAnswers } from '@/components/hr/HrNoticeAnswers';
import { HrNoticeOnly } from '@/components/hr/HrNoticeOnly';
import { HrNoticePreview } from '@/components/hr/HrNoticePreview';
import { HrPaperSheet, HrPublishSheet, HrTakeBackNoticeSheet, THE_NOTICE } from '@/components/hr/HrNoticeSheets';
import { HrButtons, HrLocked, HrNotUpToDate, HrSection, HrStatuses, HrText } from '@/components/hr/HrParts';
import { HrSheetText } from '@/components/hr/HrSheet';
import { Button, Card, EmptyState, Muted, Screen } from '@/components/ui';
import { useHrRights } from '@/hooks/use-hr-access';
import { useHrAddress } from '@/hooks/use-hr-address';
import { useHrSender } from '@/hooks/use-hr-answers';
import { useHrNotice, useHrNoticePeople } from '@/hooks/use-hr-notice';
import { useReadOnlyPlan } from '@/hooks/use-plan';
import { getApiErrorMessage } from '@/lib/api-error';
import { formatDay } from '@/lib/hr/dates';
import { NOTICE_CHANGES } from '@/lib/hr/notice-requests';
import { beforePublishing, languagesText, NOTICE_SHOWN, NOTICE_WORDS, notInForceText, publishedText, versionsOf, versionStatus } from '@/lib/hr/notice-text';
import { NOTICE_STATES, type NoticeDraft, type NoticePerson, type NoticeState, type PublishedNotice } from '@/lib/hr/notice-types';
import { colors, spacing } from '@/theme';

/** The text people read before they check in, and what they answered. */
export default function HrPrivacyNoticeScreen() {
  return (
    <Screen style={styles.screen}>
      <HrNoticeOnly><PrivacyNotice /></HrNoticeOnly>
    </Screen>
  );
}

const ADDRESS = { view: ['people'], show: NOTICE_STATES, search: 'search' } as const;

function PrivacyNotice() {
  const query = useHrNotice();
  const { asked, change } = useHrAddress(ADDRESS, ['view']);
  // In a company with an HR role an Admin may read all of this, but not change it.
  const { changePeople } = useHrRights();
  const readOnly = useReadOnlyPlan();
  const mayChange = changePeople && !readOnly;
  return (
    <>
      <FilterChips value={asked.view ?? ''} onChange={(next) => change({ view: next })} options={[{ value: '', label: 'Text and versions' }, { value: 'people', label: 'Who has read it' }]} />
      {changePeople ? null : <HrLocked>{NOTICE_WORDS.readOnly}</HrLocked>}
      {changePeople && readOnly ? <HrLocked>Your workspace is read-only, so the notice cannot be changed.</HrLocked> : null}
      {!query.data ? (
        query.isError ? <ErrorState message={getApiErrorMessage(query.error, 'Could not load the privacy notice.')} onRetry={() => void query.refetch()} /> : <DetailSkeleton />
      ) : asked.view === 'people' ? <People versions={versionsOf(query.data)} mayChange={mayChange} /> : <TextAndVersions state={query.data} query={query} mayChange={mayChange} />}
    </>
  );
}

/** The window over the page. It keeps the text it was opened with. */
type Asking = { what: 'READ'; title: string; subtitle: string; notice: NoticeDraft | PublishedNotice } | { what: 'PUBLISH'; draft: NoticeDraft; before: PublishedNotice | null } | { what: 'TAKE_BACK'; notice: PublishedNotice };

function TextAndVersions({ state, query, mayChange }: { state: NoticeState; query: ReturnType<typeof useHrNotice>; mayChange: boolean }) {
  const { draft, coming, current } = state;
  const insets = useSafeAreaInsets();
  const sender = useHrSender(NOTICE_CHANGES);
  const [asking, setAsking] = useState<Asking | null>(null);
  const close = () => setAsking(null);
  const busy = sender.isBusy(THE_NOTICE);
  const versions = versionsOf(state);
  const missing = beforePublishing(state);
  const read = (notice: PublishedNotice) => setAsking({ what: 'READ', title: `Version ${notice.version}`, subtitle: `From ${formatDay(notice.from)}`, notice });
  return (
    <ScrollView
      contentContainerStyle={[styles.content, { paddingBottom: insets.bottom + spacing.xl }]}
      refreshControl={<RefreshControl refreshing={query.isRefetching} onRefresh={() => void query.refetch()} tintColor={colors.primary} />}
    >
      <HrNotUpToDate query={query} />
      <HrText tone="muted">{NOTICE_WORDS.about}</HrText>
      {current ? null : <HrSheetText tone="warning">{`No notice is in force. ${notInForceText(state)}`}</HrSheetText>}
      <HrSection title={draft ? 'Draft of the next version' : 'Next version'}>
        {draft ? null : <HrText tone="muted">{versions.length > 0 ? NOTICE_WORDS.next : NOTICE_WORDS.first}</HrText>}
        {draft && missing.length === 0 ? <HrText>Ready to publish</HrText> : null}
        {missing.length > 0 ? <HrText tone="strong">Before you can publish</HrText> : null}
        {missing.map((text) => <HrSheetText key={text} tone="warning">{text}</HrSheetText>)}
        <HrButtons>
          {draft ? <Button label="Preview" variant="ghost" size="sm" fullWidth={false} accessibilityLabel="Preview the draft" onPress={() => setAsking({ what: 'READ', title: 'Draft', subtitle: 'As people read it on the phone', notice: draft })} /> : null}
          {mayChange ? <Button label={draft ? 'Edit draft' : 'Write a new version'} icon="create-outline" variant="secondary" size="sm" fullWidth={false} disabled={busy} onPress={() => router.push('/hr/privacy-notice-edit' as Href)} /> : null}
          {mayChange && draft ? <Button label="Publish" size="sm" fullWidth={false} disabled={busy || missing.length > 0} onPress={() => setAsking({ what: 'PUBLISH', draft, before: versions[0] ?? null })} /> : null}
        </HrButtons>
      </HrSection>
      {versions.length === 0 ? <EmptyState icon="shield-checkmark-outline" {...NOTICE_WORDS.noVersion} /> : null}
      {versions.map((notice) => (
        <HrSection key={notice.id} title={`Version ${notice.version}`}>
          <HrStatuses statuses={[versionStatus(notice, state)]} />
          <DetailField label="First day" value={formatDay(notice.from)} />
          <DetailField label="Languages" value={languagesText(notice)} />
          <DetailField label="Published" value={publishedText(notice)} />
          <HrButtons>
            <Button label="Read" variant="secondary" size="sm" fullWidth={false} accessibilityLabel={`Read version ${notice.version}`} onPress={() => read(notice)} />
            {mayChange && notice.id === coming?.id ? <Button label="Take back" variant="secondary" size="sm" fullWidth={false} disabled={busy} accessibilityLabel={`Take back version ${notice.version}`} onPress={() => setAsking({ what: 'TAKE_BACK', notice })} /> : null}
          </HrButtons>
        </HrSection>
      ))}
      {asking?.what === 'READ' ? <HrNoticePreview title={asking.title} subtitle={asking.subtitle} notice={asking.notice} onClose={close} /> : null}
      {asking?.what === 'PUBLISH' ? <HrPublishSheet draft={asking.draft} before={asking.before} sender={sender} onClose={close} /> : null}
      {asking?.what === 'TAKE_BACK' ? <HrTakeBackNoticeSheet notice={asking.notice} sender={sender} onClose={close} /> : null}
    </ScrollView>
  );
}

/** Who has read it, by name. */
function People({ versions, mayChange }: { versions: PublishedNotice[]; mayChange: boolean }) {
  const { asked, change, isFiltered, showAll } = useHrAddress(ADDRESS, ['view']);
  const { show, search } = asked;
  const list = useHrNoticePeople({ state: show, search });
  const sender = useHrSender(NOTICE_CHANGES);
  const { isOwnRecord } = useHrRights();
  const [signing, setSigning] = useState<NoticePerson | null>(null);
  if (versions.length === 0) return <EmptyState icon="people-outline" {...NOTICE_WORDS.nobody} />;
  return (
    <>
      <HrList
        list={list}
        about="the answers"
        part={JSON.stringify(asked)}
        search={{ value: search, placeholder: 'Search people', onSearch: (typed) => change({ search: typed }) }}
        isFiltered={isFiltered}
        onShowAll={showAll}
        empty={{ icon: 'people-outline', title: 'Nobody here', message: 'Nobody works here yet.' }}
        renderItem={(person) => (
          <Card style={styles.person}>
            <HrText tone="strong">{person.name}</HrText>
            <Muted>{person.shop ?? 'No shop'}</Muted>
            <HrNoticeAnswers person={person} />
            {mayChange && !isOwnRecord(person.employeeId) ? <Button label={NOTICE_WORDS.PAPER.title} variant="secondary" size="sm" fullWidth={false} disabled={sender.isBusy(person.employeeId)} accessibilityLabel={`${NOTICE_WORDS.PAPER.title}: ${person.name}`} onPress={() => setSigning(person)} /> : null}
          </Card>
        )}
      >
        <FilterChips value={show ?? ''} onChange={(next) => change({ show: next })} options={NOTICE_SHOWN} />
      </HrList>
      {signing ? <HrPaperSheet person={signing} versions={versions} sender={sender} onClose={() => setSigning(null)} /> : null}
    </>
  );
}

const styles = StyleSheet.create({
  screen: { paddingBottom: 0 },
  content: { gap: spacing.md },
  person: { gap: spacing.sm, marginBottom: 0 },
});
