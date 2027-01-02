import { useState } from 'react';
import { ScrollView, StyleSheet } from 'react-native';
import { router, type Href } from 'expo-router';
import { Notice, Panel, Words } from '@/components/crm/bits';
import { PlanField } from '@/components/crm/PlanField';
import { ChoiceChips } from '@/components/ShopChips';
import { HrYesNoField } from '@/components/hr/HrFields';
import { SelectField } from '@/components/SelectField';
import { Button, Input, Muted, Screen } from '@/components/ui';
import { useCheckPerson, useCrmAccess, useCrmSetup } from '@/hooks/use-crm';
import { useTakeStep } from '@/hooks/use-crm-steps';
import { useDebounce } from '@/hooks/use-debounce';
import { askToLeave, useLeaveGuard } from '@/hooks/use-leave-guard';
import { useScreenOpen } from '@/hooks/use-screen-open';
import { leadPage } from '@/lib/crm/crm-links';
import { checkHint, checkOf, CONSENT, emptyLead, isLeadTyped, knownPerson, leadBody, leadProblems, type LeadProblems, type TypedLead } from '@/lib/crm/lead-form';
import { isGivenAway, type GivenAway, type LeadDetail } from '@/lib/crm/types';
import { dayFromToday, plannedFor } from '@/lib/crm/when';
import { sourcesByHand } from '@/lib/crm/words';
import { leaveQuestion } from '@/lib/kit/leave-rules';
import { colors, spacing } from '@/theme';

/** For the list of the company, which gives it to a shop later. Chosen on purpose, so it is another value than "not chosen". */
const NO_SHOP = 'none';

/** Adding a lead by hand: the phone number first, because it says whether the person is known already. */
export default function NewLeadScreen() {
  const access = useCrmAccess();
  const setup = useCrmSetup();
  const step = useTakeStep();
  const screenOpen = useScreenOpen();
  const [start] = useState<TypedLead>(() => emptyLead(plannedFor(dayFromToday(1))));
  const [typed, setTyped] = useState(start);
  const [chosenShop, setChosenShop] = useState<string | null>(null);
  const [more, setMore] = useState(false);
  const [problems, setProblems] = useState<LeadProblems>({});
  const set = (change: Partial<TypedLead>) => setTyped((now) => ({ ...now, ...change }));
  // While it is being sent the page stays: a lead that is refused then is nowhere but in this form.
  const question = leaveQuestion({ isTyped: isLeadTyped(typed, start), stage: step.busy ? 'sending' : 'open', keepsDraft: false, keepsSent: false });
  const letGo = useLeaveGuard(question, () => askToLeave(question, () => undefined));

  const chosen = chosenShop ?? access.homeShopId;
  const shopId = chosen === NO_SHOP ? '' : chosen;
  const sources = sourcesByHand(setup.doc);
  // Asked about the shop the lead goes to: what other shops know of the person stays theirs.
  const asked = useDebounce(JSON.stringify(checkOf(typed)), 500);
  const person = JSON.parse(asked) as ReturnType<typeof checkOf>;
  const check = useCheckPerson({ ...person, shopId }, person !== null && chosen !== '');
  const answer = person ? check.data : undefined;

  const save = async () => {
    const wrong = leadProblems(typed, { shopId, mayBeWithoutShop: chosen === NO_SHOP });
    setProblems(wrong);
    if (wrong.email || wrong.budget) setMore(true);
    if (Object.keys(wrong).length > 0) return step.setProblem('Look at the fields that are marked in red.');
    const name = typed.name.trim();
    let made: LeadDetail | GivenAway | undefined;
    const done = await step.take<LeadDetail | GivenAway>({ kind: 'lead', about: name, method: 'post', path: '/crm/leads', body: leadBody(typed, shopId) }, { saved: `${name} was added`, onAnswer: (lead) => { made = lead; } });
    if (!done) return;
    // Another page is in front by now. The form stays behind it, and takes the next lead.
    if (!screenOpen()) return setTyped(start);
    letGo();
    if (made && !isGivenAway(made)) router.replace(leadPage(made.id) as Href);
    else if (router.canGoBack()) router.back();
    else router.replace('/crm' as Href);
  };

  return (
    <Screen footer={<>{step.problem ? <Words tone="wrong">{step.problem}</Words> : null}<Button label="Save lead" loading={step.busy} onPress={() => void save()} /></>}>
      <ScrollView contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
        <Input label="Phone number" value={typed.phone} onChangeText={(phone) => set({ phone })} keyboardType="phone-pad" maxLength={30} autoFocus hint={checkHint({ asked: person !== null, checking: check.isFetching, failed: check.isError, answer })} />
        {answer ? knownPerson(answer).map((one) => (
          <Notice key={one.title} tone={one.tone} title={one.title} text={one.text}>
            {one.lead ? <Button label="Open that lead" variant="secondary" size="sm" fullWidth={false} onPress={() => router.push(leadPage(one.lead!.id) as Href)} /> : null}
          </Notice>
        )) : null}
        <Input label="Name" value={typed.name} onChangeText={(name) => set({ name })} placeholder="Person or company" maxLength={150} autoCapitalize="words" error={problems.name} />
        <Input label="What do they need?" value={typed.need} onChangeText={(need) => set({ need })} placeholder="Example: 20 office chairs, in two weeks" maxLength={2000} multiline />

        <Words tone="strong">Where did they come from?</Words>
        {sources.length > 0 ? <ChoiceChips options={sources.map((one) => ({ value: one.key, label: one.name }))} value={typed.sourceKey} onChange={(sourceKey) => set({ sourceKey })} /> : setup.isError ? <Button label="Could not load the sources. Try again" variant="secondary" size="sm" onPress={() => void setup.refetch()} /> : <Muted>Loading…</Muted>}
        {problems.sourceKey ? <Words tone="wrong">{problems.sourceKey}</Words> : null}

        {access.shops.length > 1 || access.company ? (
          <SelectField label="Shop" value={chosen} onChange={setChosenShop} error={problems.shop} options={[...access.shops.map((one) => ({ value: one.id, label: one.name })), ...(access.company ? [{ value: NO_SHOP, label: 'No shop yet' }] : [])]} />
        ) : problems.shop ? <Words tone="wrong">You do not work in a shop yet. Ask your manager.</Words> : null}
        <PlanField value={typed.followUp} onChange={(followUp) => set({ followUp })} error={problems.followUp} />

        <Panel title="Did they agree to be contacted?">
          {CONSENT.map((one, at) => <HrYesNoField key={one.label} label={one.label} value={typed.agreed[at]} onChange={(yes) => set({ agreed: typed.agreed.map((was, i) => (i === at ? yes : was)) })} />)}
          <Muted>Switch on only what they said. The date and your name are saved with it.</Muted>
        </Panel>

        {more ? (
          <>
            <Input label="Company" value={typed.organisation} onChangeText={(organisation) => set({ organisation })} maxLength={150} />
            <Input label="Email" value={typed.email} onChangeText={(email) => set({ email })} keyboardType="email-address" autoCapitalize="none" autoCorrect={false} maxLength={254} error={problems.email} />
            <Input label="City" value={typed.city} onChangeText={(city) => set({ city })} maxLength={100} />
            {setup.doc && !setup.isHidden('budget') ? <Input label="Budget" value={typed.budget} onChangeText={(budget) => set({ budget })} keyboardType="decimal-pad" placeholder="₹" error={problems.budget} /> : null}
          </>
        ) : <Button label="More details" variant="ghost" size="sm" onPress={() => setMore(true)} />}
      </ScrollView>
    </Screen>
  );
}

const styles = StyleSheet.create({ content: { gap: spacing.sm, paddingBottom: spacing.xl, backgroundColor: colors.bg } });
