import { Pressable, StyleSheet, View } from 'react-native';
import { router, type Href } from 'expo-router';
import { CallButton, dial, Words } from '@/components/crm/bits';
import { Badge } from '@/components/ui';
import { useCrmAccess } from '@/hooks/use-crm';
import { dealPage, leadCallPage, leadPage } from '@/lib/crm/crm-links';
import type { Deal, Lead, Setup } from '@/lib/crm/types';
import { agoText, isOverdue, plainDayText, whenText } from '@/lib/crm/when';
import { canDial, companyLine, money, shopOfRow, stageName, stageTone, statusName, statusTone } from '@/lib/crm/words';
import { colors, radius, spacing } from '@/theme';

type Doc = Setup['document'] | undefined;

/** Opens the question how the call went, and then the dialler over it: whoever comes back finds the question. */
export function callLead(lead: Pick<Lead, 'id' | 'phone'>, mayWrite: boolean): void {
  if (!canDial(lead.phone)) return;
  router.push((mayWrite ? leadCallPage(lead.id) : leadPage(lead.id)) as Href);
  dial(lead.phone);
}

/** One lead in a list. `text` and `when`: what My day says in place of the need and the next follow-up. */
export function LeadRow({ lead, doc, when, late, text }: { lead: Lead; doc: Doc; when?: string; late?: boolean; text?: string }) {
  const access = useCrmAccess();
  const next = lead.nextFollowUpAt;
  const line = when ?? (next ? `Follow up ${whenText(next)}` : `Added ${agoText(lead.createdAt)}`);
  const isLate = late ?? (next !== null && isOverdue(next));
  const need = text ?? lead.need;
  const shop = shopOfRow(access.shops, lead.shop);
  const from = [companyLine(lead), shop].filter(Boolean).join(' · ');
  return (
    <View style={styles.card}>
      <Pressable onPress={() => router.push(leadPage(lead.id) as Href)} style={({ pressed }) => [styles.main, pressed && styles.pressed]} accessibilityRole="button" accessibilityLabel={[lead.name, statusName(doc, lead.statusKey), line, shop].filter(Boolean).join(', ')}>
        <View style={styles.head}>
          <View style={styles.name}><Words tone="strong">{lead.name}</Words></View>
          <Badge label={statusName(doc, lead.statusKey)} tone={statusTone(lead.statusKind)} />
        </View>
        {from ? <Words tone="muted">{from}</Words> : null}
        {need ? <Words>{need.length > 140 ? `${need.slice(0, 140)}…` : need}</Words> : null}
        <Words tone={isLate ? 'late' : 'muted'}>{line}</Words>
      </Pressable>
      {canDial(lead.phone) ? <CallButton name={lead.name} onPress={() => callLead(lead, access.write)} /> : null}
    </View>
  );
}

export function DealRow({ deal, doc }: { deal: Deal; doc: Doc }) {
  const shop = shopOfRow(useCrmAccess().shops, deal.shop);
  const who = deal.contact.organisation ?? deal.contact.name;
  const facts = [money(deal.value), deal.expectedOn && deal.stageKind === 'OPEN' ? `by ${plainDayText(deal.expectedOn)}` : ''].filter(Boolean).join(' · ');
  return (
    <Pressable onPress={() => router.push(dealPage(deal.id) as Href)} style={({ pressed }) => [styles.card, pressed && styles.pressed]} accessibilityRole="button" accessibilityLabel={[deal.title, who, stageName(doc, deal, deal.stageKey), shop].filter(Boolean).join(', ')}>
      <View style={styles.main}>
        <View style={styles.head}>
          <View style={styles.name}><Words tone="strong">{deal.title}</Words></View>
          <Badge label={stageName(doc, deal, deal.stageKey)} tone={stageTone(deal.stageKind)} />
        </View>
        <Words tone="muted">{[who, deal.owner?.name, shop].filter(Boolean).join(' · ')}</Words>
        {facts ? <Words>{facts}</Words> : null}
      </View>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  card: { flexDirection: 'row', alignItems: 'center', gap: spacing.md, padding: spacing.md, borderRadius: radius.lg, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.card },
  main: { flex: 1, gap: 2 },
  head: { flexDirection: 'row', alignItems: 'flex-start', gap: spacing.sm },
  name: { flex: 1 },
  pressed: { opacity: 0.85 },
});
