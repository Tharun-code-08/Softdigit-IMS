import { useState } from 'react';
import { DetailField } from '@/components/DetailField';
import { FilterChips } from '@/components/FilterChips';
import { HrFold } from '@/components/hr/HrFold';
import { HrHeadedList } from '@/components/hr/HrHeadedList';
import { HrRow } from '@/components/hr/HrLinks';
import { HrButtons, HrItem, HrSection, HrText } from '@/components/hr/HrParts';
import { HrMonthChoice } from '@/components/hr/HrPayFields';
import { HrFacts, HrSheet, HrSheetText } from '@/components/hr/HrSheet';
import { showToast } from '@/components/Toast';
import { Button, EmptyState } from '@/components/ui';
import { useHrAddress } from '@/hooks/use-hr-address';
import { useHrSender, type HrSender } from '@/hooks/use-hr-answers';
import { useAskedMonth, useCovers, usePayRights } from '@/hooks/use-hr-payroll';
import { useHrWindow } from '@/hooks/use-hr-window';
import { useWholeList } from '@/hooks/use-whole-list';
import { acceptRequest } from '@/lib/hr/cover-form';
import {
  acceptedLines, acceptedOf, acceptedText, acceptInSteps, coverColumns, coverParts, COVERS_WORDS, coverSummary, fullMonthText, isForOwner, leftOutText, proposedFor, toChoose, type AcceptEnd, type CoverColumns,
} from '@/lib/hr/cover-list';
import { formatMonth } from '@/lib/hr/dates';
import type { CoversAccepted } from '@/lib/hr/employee-pay-types';
import { hrKeys, PAY_CHANGES } from '@/lib/hr/hr-keys';
import { paySetupPath, salaryPath } from '@/lib/hr/hr-pages';
import { openHrAddress } from '@/lib/hr/open-page';
import type { CoverPerson, PaySetup } from '@/lib/hr/pay-types';
import { people as countedPeople } from '@/lib/hr/payroll-format';
import { personLabel } from '@/lib/hr/people';
import { STILL_SENDING } from '@/lib/hr/save-problem';
import { taxLinkText } from '@/lib/hr/tax-text';

/** The server saves one person after the other. */
const MANY_MS = 120_000;
const idOf = ({ employee }: CoverPerson) => employee.id;

/** Who is in PF and in ESI, for the whole company, and about whom HR has to decide, also about professional tax. The website's salary/CoversPage. */
export function HrCovers({ setup }: { setup: PaySetup }) {
  const { isOwnerOrHr } = usePayRights();
  // Professional tax is for every company, but only the Owner and HR are told of it.
  if (!setup.pfRegistered && !setup.esiRegistered && !isOwnerOrHr) {
    return <EmptyState icon="document-text-outline" title={COVERS_WORDS.notRegistered} message={COVERS_WORDS.notRegisteredMore} actionLabel="Open Pay setup" onAction={() => openHrAddress(paySetupPath())} />;
  }
  return <List setup={setup} />;
}

function List({ setup }: { setup: PaySetup }) {
  const { isOwnerOrHr, readOnly, isOwn } = usePayRights();
  const { months, asked: month, setMonth } = useAskedMonth(setup.firstMonth);
  const { asked, change } = useHrAddress({ show: ['open'] });
  // Everybody else is told of no proposal, so for them there is nothing to filter.
  const onlyOpen = isOwnerOrHr && asked.show === 'open';
  const query = useCovers({ month, onlyOpen });
  const { data: covers } = query;
  const people = covers?.people ?? [];
  const list = useWholeList(query, people, idOf);
  const sender = useHrSender(PAY_CHANGES);
  /** As they were shown when the button was pressed. The list behind the window can change meanwhile. */
  const [accepting, setAccepting] = useState<{ people: CoverPerson[]; month: string } | null>(null);
  const [leftOut, setLeftOut] = useState<ReturnType<typeof leftOutText>>(null);
  const proposed = readOnly ? [] : proposedFor(people);
  const columns = covers ? coverColumns(setup, covers) : null;

  function finish(end: AcceptEnd, of: readonly CoverPerson[]) {
    if (end.saved > 0) showToast(`Accepted for ${countedPeople(end.saved)}`);
    setLeftOut(leftOutText(end, of));
    setAccepting(null);
  }

  const head = (
    <>
      <HrText tone="muted">{COVERS_WORDS.about}</HrText>
      {setup.firstMonth === null ? <HrMonthChoice label="From which month" months={months} value={covers?.month ?? (month || setup.month)} onChange={setMonth} hint={isOwnerOrHr ? COVERS_WORDS.monthHelp : COVERS_WORDS.monthShown} /> : null}
      {isOwnerOrHr ? (
        <FilterChips
          value={onlyOpen ? 'open' : 'all'}
          onChange={(next) => change({ show: next === 'open' ? next : '' })}
          options={[{ value: 'open', label: covers && covers.open > 0 ? `To decide (${covers.open})` : 'To decide' }, { value: 'all', label: 'Everybody' }]}
        />
      ) : null}
      {proposed.length > 0 ? <Button label={`Accept the proposals for ${countedPeople(proposed.length)}`} disabled={sender.busy || query.isRefetchError} onPress={() => setAccepting({ people: proposed, month })} /> : null}
      {leftOut ? <HrSection title={leftOut.title} warning>{leftOut.lines.map((line, index) => <HrText key={index}>{line}</HrText>)}</HrSection> : null}
    </>
  );
  return (
    <>
      <HrHeadedList
        list={list}
        about="who is in PF and in ESI"
        head={head}
        readAgain={hrKeys.payroll}
        empty={onlyOpen
          ? { icon: 'checkmark-circle-outline', title: COVERS_WORDS.decided, message: COVERS_WORDS.decidedMore }
          : { icon: 'people-outline', title: COVERS_WORDS.nobody, message: covers ? `Nobody works here from ${formatMonth(covers.month)} on.` : '' }}
        renderItem={(person) => <PersonRow person={person} columns={columns} month={month} isOwn={isOwn(person.employee.id)} />}
      />
      {accepting ? <AcceptSheet {...accepting} sender={sender} onEnd={(end) => finish(end, accepting.people)} onClose={() => setAccepting(null)} /> : null}
    </>
  );
}

/** One row of the table of the website. What has to be decided stands on it, and after a tap why, what holds now, and the page where one decides. */
function PersonRow({ person, columns, month, isOwn }: { person: CoverPerson; columns: CoverColumns | null; month: string; isOwn: boolean }) {
  const { employee, isPayHidden } = person;
  const parts = columns ? coverParts(person, columns) : [];
  const { onSalary, link } = toChoose(person);
  return (
    <HrFold title={personLabel(employee)} summary={coverSummary(parts)} statuses={isPayHidden ? ['pay-hidden'] : []}>
      <DetailField label="A full month" value={fullMonthText(person)} />
      {parts.map(({ scheme, now, open }) => (
        <HrItem key={scheme} first={false}>
          <HrText tone="muted">{scheme}</HrText>
          {now ? <HrText>{now}</HrText> : null}
          {open ? <HrText tone="strong">{open.title}</HrText> : null}
          {open ? <HrText>{open.why}</HrText> : null}
        </HrItem>
      ))}
      {isForOwner(person, isOwn) ? <HrText tone="muted">{COVERS_WORDS.ownerOnly}</HrText> : null}
      {link ? <HrRow title={taxLinkText(link)} to={link} /> : null}
      <HrButtons>
        <Button label={onSalary ? 'Decide' : 'Open Salary'} variant={onSalary ? 'primary' : 'secondary'} size="sm" fullWidth={false} accessibilityLabel={`${onSalary ? 'Decide about' : 'Open the salary of'} ${employee.name}`} onPress={() => openHrAddress(salaryPath(employee.id, month))} />
      </HrButtons>
    </HrFold>
  );
}

/** A yes to what is proposed for many people, asked once more with its numbers. `onEnd`: also when some were left out, or nobody knows. */
function AcceptSheet({ people, month, sender, onEnd, onClose }: { people: readonly CoverPerson[]; month: string; sender: HrSender; onEnd: (end: AcceptEnd) => void; onClose: () => void }) {
  const { problem, sending, submit } = useHrWindow();
  const accepted = people.map((person) => acceptedOf(person, month));

  const save = () =>
    submit({}, async () => {
      // Each step is about its own people: the one before is read again while the next one is on its way.
      const end = await acceptInSteps(accepted, async (some) => {
        const sent = await sender.send<CoversAccepted>(some.map(({ employeeId }) => employeeId), { ...acceptRequest(some), timeoutMs: MANY_MS });
        return sent && sent.data;
      });
      if (!end) return STILL_SENDING;
      onEnd(end);
    });

  return (
    <HrSheet
      title={`Accept the proposals for ${countedPeople(people.length)}?`}
      busy={sending}
      endIsNew={problem.window}
      onClose={onClose}
      footer={
        <>
          <Button label="Go back" variant="secondary" size="sm" disabled={sending} onPress={onClose} />
          <Button label="Accept" size="sm" loading={sending} onPress={() => void save()} />
        </>
      }
    >
      <HrSheetText>{acceptedText(accepted)}</HrSheetText>
      <HrSheetText>{COVERS_WORDS.canChange}</HrSheetText>
      <HrFold title="What is accepted for whom" summary={countedPeople(people.length)}>
        {people.map((person) => <HrFacts key={idOf(person)} heading lines={[personLabel(person.employee), ...acceptedLines(person)]} />)}
      </HrFold>
      {problem.window ? <HrSheetText tone="problem">{problem.window}</HrSheetText> : null}
    </HrSheet>
  );
}
