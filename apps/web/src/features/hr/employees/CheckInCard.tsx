import { useState } from 'react';
import { useCheckInRules, type PersonCheckInRule, type PersonCheckInRules } from '@/hooks/use-check-in-rules';
import { hasPermission } from '@/lib/permissions';
import { useAuthStore } from '@/store/authStore';
import { formatDate } from '../data/dates';
import { Banner, Button, ButtonLink, Card, CardTitle, DetailList, DetailRow, LoadProblem } from '../ui/basics';
import { Loaded } from '../ui/page';
import { CheckInRuleDialog } from './CheckInRuleDialog';
import { NO_HOME_SHOP, otherShops, ruleText, WAYS } from './check-in-text';
import { FROM_HR } from './form-link';
import { TakeBackCheckInDialog } from './TakeBackCheckInDialog';

const TITLE = 'How this person checks in';

/** This button goes with the change it takes back, so the window gives the keyboard back to the card. */
const focusCard = (button: HTMLElement) => button.closest('section')?.focus();

export function CheckInCard({ employeeId, name }: { employeeId: string; name: string }) {
  const rules = useCheckInRules(employeeId);
  const canChange = useAuthStore((s) => hasPermission(s.user, 'employee:write'));
  const [changing, setChanging] = useState(false);
  const [takingBack, setTakingBack] = useState<PersonCheckInRule | null>(null);
  const mayChange = canChange && rules.data?.under18 === false;

  return (
    <Card tabIndex={-1} aria-label={TITLE} data-testid="check-in-card">
      <CardTitle action={mayChange && <Button size="small" look="secondary" onClick={() => setChanging(true)}>Change</Button>}>{TITLE}</CardTitle>
      {rules.isError && <div className="px-4 pb-4"><LoadProblem what="way of checking in" error={rules.error} onRetry={() => void rules.refetch()} /></div>}
      {/* A failed refresh keeps the rules on screen, under the message. */}
      {(rules.data || !rules.isError) && (
        <Loaded query={rules}>
          {(data) => (
            <>
              <div className="flex flex-col gap-4 px-4 pb-4">
                {data.under18 ? <Under18 rules={data} /> : <HoldsToday rules={data} />}
                {!data.birthDateKnown && (
                  <Banner
                    tone="warning"
                    title="The birth date is missing"
                    message="HR always marks the days of people under 18. Without a birth date nobody is treated as under 18."
                    action={canChange && <ButtonLink look="secondary" size="small" to={`/hr/employees/${encodeURIComponent(employeeId)}/edit`} state={FROM_HR}>Add it</ButtonLink>}
                  />
                )}
              </div>
              {data.coming.length > 0 && <Coming rules={data} onTakeBack={canChange ? setTakingBack : undefined} />}
              {changing && <CheckInRuleDialog employeeId={employeeId} name={name} rules={data} onClose={() => setChanging(false)} />}
              {takingBack && <TakeBackCheckInDialog employeeId={employeeId} name={name} rule={takingBack} homeShop={data.homeShop} onClose={() => setTakingBack(null)} />}
            </>
          )}
        </Loaded>
      )}
    </Card>
  );
}

function HoldsToday({ rules: { now, homeShop } }: { rules: PersonCheckInRules }) {
  const { title, body } = WAYS[now?.way ?? 'PHONE'];
  const others = otherShops(now, homeShop).map((shop) => shop.name);
  return (
    <>
      <p className="hr-body">{body}{!now && ' This holds for everybody until HR sets something else.'}</p>
      <DetailList>
        <DetailRow label="Today">{title}</DetailRow>
        {(now?.way ?? 'PHONE') === 'PHONE' && (
          <>
            <DetailRow label="Allowed shops">{homeShop ? [`${homeShop.name} (home shop, always allowed)`, ...others].join(', ') : NO_HOME_SHOP}</DetailRow>
            {homeShop && <DetailRow label="Also outside the shop">{now?.outside ? 'Yes' : 'No, the rule of the home shop decides'}</DetailRow>}
          </>
        )}
        {now && <DetailRow label="From which day">{formatDate(now.from)}</DetailRow>}
        {now?.reason && <DetailRow label="Reason">{now.reason}</DetailRow>}
      </DetailList>
    </>
  );
}

function Under18({ rules: { now, coming, homeShop } }: { rules: PersonCheckInRules }) {
  return (
    <>
      <Banner tone="info" title={WAYS.HR_MARKS.title} message="This person is under 18, so this cannot be changed. HR always marks their days, and the app never asks for location or camera." />
      {now && <p className="hr-body">Set here, but not used before the 18th birthday: {ruleText(now, homeShop)}.</p>}
      {!now && coming.length === 0 && <p className="hr-body">From the 18th birthday on they check in by phone, and this can be changed.</p>}
    </>
  );
}

function Coming({ rules: { coming, homeShop, under18 }, onTakeBack }: { rules: PersonCheckInRules; onTakeBack?: (rule: PersonCheckInRule) => void }) {
  return (
    <ul aria-label="Coming changes">
      {coming.map((rule) => (
        <li key={rule.id} className="hr-sub flex flex-wrap items-center justify-between gap-4 border-t border-hr-pressed px-4 py-3">
          <div className="min-w-0">
            <p className="min-w-0 break-words font-semibold">From {formatDate(rule.from)}: {ruleText(rule, homeShop)}</p>
            {under18 && <p className="mt-1">It counts only from the 18th birthday on.</p>}
            {rule.reason && <p className="mt-1 wrap-anywhere">Reason: {rule.reason}</p>}
          </div>
          {onTakeBack && <Button size="small" look="secondary" aria-label={`Take it back: the change from ${formatDate(rule.from)}`} onClick={(event) => { focusCard(event.currentTarget); onTakeBack(rule); }}>Take it back</Button>}
        </li>
      ))}
    </ul>
  );
}
