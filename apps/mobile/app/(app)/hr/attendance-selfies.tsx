import { useState } from 'react';
import { StyleSheet } from 'react-native';
import { useIsFocused } from 'expo-router';
import { FilterChips } from '@/components/FilterChips';
import { HrAttendanceOnly } from '@/components/hr/HrAttendanceOnly';
import { HrFaceDetails } from '@/components/hr/HrFaceCheck';
import { HrFold } from '@/components/hr/HrFold';
import { HrList } from '@/components/hr/HrList';
import { HrButtons, HrLocked, HrNoScreenshots, HrText } from '@/components/hr/HrParts';
import { HrRefusalSheet } from '@/components/hr/HrRefusalSheet';
import { HrSelfieCard } from '@/components/hr/HrSelfieCard';
import { HrSheet, HrSheetText } from '@/components/hr/HrSheet';
import { HrDayStepper } from '@/components/hr/HrSteppers';
import { StaleNotice } from '@/components/StaleNotice';
import { Button, EmptyState, Screen } from '@/components/ui';
import { useHrRights } from '@/hooks/use-hr-access';
import { useHrAddress } from '@/hooks/use-hr-address';
import { useHrAttendanceDay } from '@/hooks/use-hr-attendance';
import { useHrFacesToConfirm } from '@/hooks/use-hr-check-in';
import { useHrRefusals } from '@/hooks/use-hr-refusals';
import { useWholeList } from '@/hooks/use-whole-list';
import { getApiErrorMessage } from '@/lib/api-error';
import { DAY } from '@/lib/hr/address';
import { companyToday, dayIn, stampText } from '@/lib/hr/clock';
import type { FaceToConfirm } from '@/lib/hr/face-text';
import { FACES, inShow, RECORDED, selfiesOf, SELFIE_SHOWS, SELFIE_WORDS, SHOW, WHO_TITLE, whoSees, type Selfie, type Show } from '@/lib/hr/selfie-check';

/** The selfies of the check-ins of one day, and the registered faces that HR has to confirm. No photo is loaded before somebody presses "View". */
export default function HrSelfieCheckScreen() {
  const { holds } = useHrRights();
  return (
    <Screen style={styles.screen}>
      <HrAttendanceOnly>
        {holds('attendance:private')
          ? <SelfieCheck />
          : <EmptyState icon="lock-closed-outline" title="You cannot see selfies" message="Ask the Owner when you need to look at the photos of check-ins." />}
      </HrAttendanceOnly>
    </Screen>
  );
}

const SHOWS = Object.keys(SHOW) as Show[];
const withCount = (label: string, count: number | undefined) => (count === undefined ? label : `${label} (${count})`);
const selfieId = ({ punch }: Selfie) => punch.id;
const faceId = ({ employeeId }: FaceToConfirm) => employeeId;

function SelfieCheck() {
  const today = companyToday();
  const isInFront = useIsFocused();
  const { asked, change } = useHrAddress({ date: DAY, show: SELFIE_SHOWS }, ['date', 'show']);
  const date = dayIn(asked.date, today);
  const attendance = useHrAttendanceDay({ date, isInFront });
  const faces = useHrFacesToConfirm(isInFront);
  const { refusal, refuse, next } = useHrRefusals('Selfie check');
  const [asksWho, setAsksWho] = useState(false);

  // Without the face check a link to it shows the check-ins.
  const isFaces = asked.show === FACES && faces.data !== null;
  const show: Show = asked.show && asked.show !== FACES ? asked.show : 'in';
  const selfies = selfiesOf(attendance.data ?? []);
  const selfieList = useWholeList(attendance, selfies.filter((selfie) => inShow(selfie, show)), selfieId);
  const faceList = useWholeList(faces, faces.data ?? [], faceId);

  const chips = (
    <FilterChips
      value={isFaces ? FACES : show}
      onChange={(value) => change({ show: value })}
      options={[
        ...SHOWS.map((value) => ({ value, label: withCount(SHOW[value], attendance.data && selfies.filter((selfie) => inShow(selfie, value)).length) })),
        ...(faces.data || isFaces ? [{ value: FACES, label: withCount(SELFIE_WORDS.faces, faces.data?.length) }] : []),
      ]}
    />
  );
  const whoAsks = <Button label={SELFIE_WORDS.whoAsks} icon="shield-checkmark-outline" variant="ghost" size="sm" fullWidth={false} onPress={() => setAsksWho(true)} />;

  return (
    <>
      {/* The windows of this page show photos of the staff. */}
      <HrNoScreenshots />
      {isFaces ? (
        <HrList
          list={faceList}
          part={FACES}
          about="the faces to confirm"
          empty={{ icon: 'checkmark-outline', ...SELFIE_WORDS.noFaces }}
          header={<HrButtons>{whoAsks}</HrButtons>}
          renderItem={({ employeeId, name, employeeCode, registeredAt }) => (
            <HrFold title={name} summary={`${employeeCode} · Registered ${stampText(registeredAt)}`}>
              <HrFaceDetails employeeId={employeeId} name={name} />
            </HrFold>
          )}
        >
          {chips}
          {faceList.view === 'empty' ? <HrButtons>{whoAsks}</HrButtons> : null}
        </HrList>
      ) : (
        <HrList
          list={selfieList}
          part={`${date} ${show}`}
          about="the selfies"
          empty={{ icon: 'camera-outline', ...SELFIE_WORDS.nothing }}
          header={
            <>
              <HrText tone="muted">{SELFIE_WORDS.about}</HrText>
              <HrLocked>{RECORDED}</HrLocked>
              <HrButtons>{whoAsks}</HrButtons>
            </>
          }
          renderItem={(selfie) => <HrSelfieCard selfie={selfie} onRefused={refuse} />}
        >
          <HrDayStepper value={date} max={today} onChange={(day) => change({ date: day === today ? '' : day })} />
          {chips}
          {selfieList.view === 'empty' ? <HrButtons>{whoAsks}</HrButtons> : null}
          {faces.isError && faces.data === undefined ? <StaleNotice message={getApiErrorMessage(faces.error, 'Could not load the faces to confirm.')} onRetry={() => void faces.refetch()} /> : null}
        </HrList>
      )}
      {asksWho ? (
        <HrSheet title={WHO_TITLE} onClose={() => setAsksWho(false)} footer={<Button label="Done" size="sm" onPress={() => setAsksWho(false)} />}>
          {whoSees(faces.data === undefined ? undefined : faces.data !== null).map((text) => <HrSheetText key={text}>{text}</HrSheetText>)}
        </HrSheet>
      ) : null}
      {refusal && !asksWho ? <HrRefusalSheet refusal={refusal} onClose={next} /> : null}
    </>
  );
}

const styles = StyleSheet.create({
  screen: { paddingBottom: 0 },
});
