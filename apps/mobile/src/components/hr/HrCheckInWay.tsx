import { useState } from 'react';
import { DetailField } from '@/components/DetailField';
import { HrActionSheet } from '@/components/hr/HrActionSheet';
import { HrCheckInWaySheet } from '@/components/hr/HrCheckInWaySheet';
import { HrItem, HrLocked, HrSection, HrText } from '@/components/hr/HrParts';
import { HrSheetText } from '@/components/hr/HrSheet';
import { StaleNotice } from '@/components/StaleNotice';
import { Button } from '@/components/ui';
import { useHrRights } from '@/hooks/use-hr-access';
import { useHrSender } from '@/hooks/use-hr-answers';
import { useHrAttendanceOn } from '@/hooks/use-hr-approvals';
import { useHrCheckInRules } from '@/hooks/use-hr-check-in';
import { useReadOnlyPlan } from '@/hooks/use-plan';
import { getApiErrorMessage } from '@/lib/api-error';
import { allowedShops, CHECK_IN_WORDS, ruleText, takeBackCheckInRequest, WAYS, type PersonCheckInRule, type PersonCheckInRules } from '@/lib/hr/check-in-text';
import { formatDate } from '@/lib/hr/dates';
import { hrKeys } from '@/lib/hr/hr-keys';
import { openHrAddress } from '@/lib/hr/open-page';

/**
 * How one person checks in, as a card of their page: what holds today and what comes, with the windows that change it. The
 * website's employees/CheckInCard. Nothing while the company has no attendance.
 */
export function HrCheckInWay({ employeeId, name }: { employeeId: string; name: string }) {
  const { holds, answersApprovals, isOwnRecord } = useHrRights();
  const readOnly = useReadOnlyPlan();
  const hasAttendance = useHrAttendanceOn(holds('employee:read')).data === true;
  const query = useHrCheckInRules(employeeId, hasAttendance);
  const sender = useHrSender([hrKeys.attendance, hrKeys.histories]);
  /** The rules as they were when the window was opened. */
  const [changing, setChanging] = useState<PersonCheckInRules | null>(null);
  const [takingBack, setTakingBack] = useState<PersonCheckInRule | null>(null);
  if (!hasAttendance) return null;

  const rules = query.data;
  const isOwn = isOwnRecord(employeeId);
  const mayChange = answersApprovals && !isOwn && !readOnly;
  return (
    <HrSection title={CHECK_IN_WORDS.title}>
      {/* What is on the screen stays when a new reading fails. */}
      {query.isError ? <StaleNotice message={getApiErrorMessage(query.error, 'Could not load the way of checking in.')} onRetry={() => void query.refetch()} /> : null}
      {!rules && !query.isError ? <HrText tone="muted">Loading the way of checking in</HrText> : null}
      {rules ? (
        <>
          {rules.under18 ? <Under18 rules={rules} /> : <HoldsToday rules={rules} />}
          {rules.birthDateKnown ? null : <HrSheetText tone="warning">{`${CHECK_IN_WORDS.noBirthDate}. ${CHECK_IN_WORDS.whyBirthDate}`}</HrSheetText>}
          {!rules.birthDateKnown && mayChange ? <Button label="Add it" variant="secondary" size="sm" fullWidth={false} accessibilityLabel={`Add the birth date of ${name}`} onPress={() => openHrAddress(`/hr/employees/${encodeURIComponent(employeeId)}/edit`)} /> : null}
          {rules.coming.map((rule) => (
            <HrItem key={rule.id} first={false}>
              <HrText tone="strong">{`From ${formatDate(rule.from)}: ${ruleText(rule, rules.homeShop)}`}</HrText>
              {rules.under18 ? <HrText>{CHECK_IN_WORDS.onlyFromBirthday}</HrText> : null}
              {rule.reason ? <HrText>{`Reason: ${rule.reason}`}</HrText> : null}
              {mayChange ? <Button label="Take it back" variant="secondary" size="sm" fullWidth={false} accessibilityLabel={`Take it back: the change from ${formatDate(rule.from)}`} onPress={() => setTakingBack(rule)} /> : null}
            </HrItem>
          ))}
          {mayChange && !rules.under18 ? <Button label="Change" icon="create-outline" variant="secondary" size="sm" fullWidth={false} accessibilityLabel={`Change how ${name} checks in`} onPress={() => setChanging(rules)} /> : null}
          {isOwn ? <HrLocked>This is your own record. Only the Owner can change it.</HrLocked> : null}
        </>
      ) : null}

      {changing ? <HrCheckInWaySheet employeeId={employeeId} name={name} rules={changing} sender={sender} onClose={() => setChanging(null)} /> : null}
      {takingBack && rules ? (
        <HrActionSheet
          title="Take back this change?"
          about={name}
          follows={[`From ${formatDate(takingBack.from)} it was to be “${ruleText(takingBack, rules.homeShop)}”. Without this change it stays as it is before that day.`]}
          label="Take back"
          danger
          done="Change taken back"
          busy={sender.isBusy(employeeId)}
          save={async () => (await sender.send([employeeId], takeBackCheckInRequest(employeeId, takingBack.id))) && { problem: null }}
          onClose={() => setTakingBack(null)}
        />
      ) : null}
    </HrSection>
  );
}

function HoldsToday({ rules }: { rules: PersonCheckInRules }) {
  const { now, homeShop } = rules;
  const way = now?.way ?? 'PHONE';
  return (
    <>
      <HrText>{[WAYS[way].body, !now && CHECK_IN_WORDS.forEverybody].filter(Boolean).join(' ')}</HrText>
      <DetailField label="Today" value={WAYS[way].title} />
      {way === 'PHONE' ? <DetailField label="Allowed shops" value={allowedShops(rules)} /> : null}
      {way === 'PHONE' && homeShop ? <DetailField label={CHECK_IN_WORDS.outside} value={now?.outside ? 'Yes' : 'No, the rule of the home shop decides'} /> : null}
      {now ? <DetailField label="From which day" value={formatDate(now.from)} /> : null}
      {now?.reason ? <DetailField label="Reason" value={now.reason} /> : null}
    </>
  );
}

function Under18({ rules: { now, coming, homeShop } }: { rules: PersonCheckInRules }) {
  return (
    <>
      <HrText tone="strong">{WAYS.HR_MARKS.title}</HrText>
      <HrSheetText tone="info">{CHECK_IN_WORDS.under18}</HrSheetText>
      {now ? <HrText>{`Set here, but not used before the 18th birthday: ${ruleText(now, homeShop)}.`}</HrText> : null}
      {!now && coming.length === 0 ? <HrText>{CHECK_IN_WORDS.fromBirthday}</HrText> : null}
    </>
  );
}
