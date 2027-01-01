import { useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import { router, type Href } from 'expo-router';
import { AppBar } from '@/components/AppBar';
import { SwitchedOff, Words } from '@/components/crm/bits';
import { ErrorState } from '@/components/ErrorState';
import { FilterChips } from '@/components/FilterChips';
import { ListSkeleton } from '@/components/ListSkeleton';
import { PagedList } from '@/components/PagedList';
import { SearchBar } from '@/components/SearchBar';
import { Badge, Muted, Screen } from '@/components/ui';
import { useChats, useCrmSetup } from '@/hooks/use-crm';
import { lastText } from '@/lib/crm/chat';
import { chatPage } from '@/lib/crm/crm-links';
import type { ChatRow } from '@/lib/crm/types';
import { agoText } from '@/lib/crm/when';
import { colors, radius, spacing } from '@/theme';

type Part = 'mine' | 'unassigned' | 'all';

/** What customers wrote to the shop's number, the newest first. It looks for new messages by itself while it is in front. */
export default function InboxScreen() {
  const setup = useCrmSetup();
  const { doc } = setup;
  const isOn = doc?.features.inbox === true;
  const [view, setView] = useState<Part>('mine');
  const [q, setQ] = useState('');
  const { list, counts } = useChats(q ? 'all' : view, q, isOn);
  const many = (label: string, count: number | undefined) => (count ? `${label} (${count})` : label);
  return (
    <Screen style={styles.screen}>
      <AppBar title="Chats" app="crm" />
      <View style={styles.body}>
        {!doc ? (setup.isError ? <ErrorState message="Could not load the CRM settings." onRetry={() => void setup.refetch()} /> : <ListSkeleton />) : !isOn ? <SwitchedOff what="Chats" /> : (
          <>
            <SearchBar placeholder="Name, number or words" onSearch={(typed) => setQ(typed.trim())} />
            {q ? null : <FilterChips options={[{ value: 'mine', label: many('Mine', counts.data?.mine) }, { value: 'unassigned', label: many('Unassigned', counts.data?.unassigned) }, { value: 'all', label: 'All' }]} value={view} onChange={(next) => setView(next as Part)} />}
            <PagedList
              key={`${view}|${q}`}
              list={list}
              renderItem={(chat) => <ChatLine chat={chat} />}
              failedMessage="Could not load the chats."
              empty={{ icon: 'chatbubbles-outline', title: q ? 'Nothing found' : 'No chats here', message: q ? 'Search for another name or word.' : 'Messages of customers to your WhatsApp number show here.' }}
              contentContainerStyle={styles.rows}
            />
          </>
        )}
      </View>
    </Screen>
  );
}

function ChatLine({ chat }: { chat: ChatRow }) {
  const last = lastText(chat);
  return (
    <Pressable onPress={() => router.push(chatPage(chat.id) as Href)} style={({ pressed }) => [styles.row, pressed && styles.pressed]} accessibilityRole="button" accessibilityLabel={`${chat.name}. ${last}${chat.waitingSince ? '. Waiting for an answer' : ''}`}>
      <View style={styles.head}>
        <View style={styles.name}><Words tone="strong">{chat.name}</Words></View>
        {chat.waitingSince ? <Badge label="Waiting" tone="warning" /> : null}
      </View>
      <Words>{last.length > 120 ? `${last.slice(0, 120)}…` : last}</Words>
      <Muted>{[agoText(chat.lastMessageAt), chat.channel === 'EMAIL' ? 'Email' : chat.channel === 'WEBSITE' ? 'Website' : '', chat.owner?.name ?? 'Nobody yet'].filter(Boolean).join(' · ')}</Muted>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  screen: { padding: 0 },
  body: { flex: 1, paddingHorizontal: spacing.base, paddingTop: spacing.base },
  rows: { gap: spacing.sm, paddingBottom: spacing.xl },
  row: { gap: 2, padding: spacing.md, borderRadius: radius.lg, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.card },
  pressed: { opacity: 0.85 },
  head: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  name: { flex: 1 },
});
