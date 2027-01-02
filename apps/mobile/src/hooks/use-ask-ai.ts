import { createContext, useContext } from 'react';
import { useRoute, useSegments } from 'expo-router';
import { useAssistantStatus } from '@/hooks/use-assistant';
import { usePhoneSwitchedOff } from '@/hooks/use-phone-switches';
import { askAiPlace, isOverTabs } from '@/lib/ask-ai';
import { worksOnlyForHr } from '@/lib/hr/who';
import { useAssistantStore } from '@/store/assistantStore';
import { useAuthStore } from '@/store/authStore';

/** Whether this person has Ask AI at all. Not before the server has said so, nor where the company or the office has switched it off. */
export function useAskAi(): { isOffered: boolean; /** An answer came while the chat was not in front. */ hasNews: boolean } {
  const isForHr = useAuthStore((s) => worksOnlyForHr(s.user));
  const isOff = usePhoneSwitchedOff('assistant');
  const { data } = useAssistantStatus({ passive: true, enabled: !isForHr && !isOff });
  const hasNews = useAssistantStore((s) => s.hasNews);
  return { isOffered: !isForHr && !isOff && data !== undefined && data.switchedOff !== true, hasNews };
}

/** The round button on the page in front, for what stands over all pages (components/AskAiButton). */
export function useRoundAskAi() {
  const askAi = useAskAi();
  const route = useSegments().join('/');
  return { isShown: askAi.isOffered && askAiPlace(route) === 'round', hasNews: askAi.hasNews, isOverTabs: isOverTabs(route) };
}

/** The first part of the route of a page, which app/(app)/_layout gives to each of them. */
export const SectionOfPage = createContext<string | null>(null);

/** How high the round button is, and how far it stands from the edges. */
export const ROUND = { size: 56, gap: 16 };

/** So much more room a page leaves below its last row, for the round button: the last row could not be read or tapped below it. 0 where there is none. */
export function useAskAiRoom(): number {
  const section = useContext(SectionOfPage);
  const { name } = useRoute();
  const { isOffered } = useAskAi();
  return isOffered && section !== null && askAiPlace(`${section}/${name}`) === 'round' ? ROUND.size + ROUND.gap : 0;
}
