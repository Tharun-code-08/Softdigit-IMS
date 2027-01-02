import { router, type Href } from 'expo-router';
import type { AskedAbout } from '@/lib/ask-ai';
import { linkedChat } from '@/lib/notification-rules';
import { useAssistantStore } from '@/store/assistantStore';
import { useAuthStore } from '@/store/authStore';
import { isLocked } from '@/store/lockStore';

const CHAT_PAGE = '/assistant';
const CHAT = CHAT_PAGE as Href;

/** There is one page for the chat. With a record over it that was opened from an answer, it is gone back to. */
function showChat(): void {
  // Going back to what is not there would take the page away that is open. In front it stays as it is, and opens if a switch of company has just closed it.
  if (useAssistantStore.getState().chatPage === 'below') router.dismissTo(CHAT);
  else router.navigate(CHAT);
}

/** Opens the chat over the page that is open. `about`: the record the next questions are about. `from`: the page, where it is no record. */
export function openAskAi({ about = null, from = null }: { about?: AskedAbout | null; from?: string | null } = {}): void {
  useAssistantStore.getState().askFrom(about, from);
  showChat();
}

/** From a page that is done with to a chat, null for a new one. That page goes: going back does not lead to it. */
export function goOnInChat(chatId: string | null): void {
  const { askFrom, openChat, chatPage } = useAssistantStore.getState();
  askFrom(null, null);
  openChat(chatId);
  if (chatPage === 'below') router.dismissTo(CHAT);
  else router.replace(CHAT);
}

/** The saved chat that the person has in front of them now, and in which company. */
export function chatInFront(): { chatId: string; companyId: string | null } | null {
  const { chatPage, activeId } = useAssistantStore.getState();
  return chatPage === 'front' && activeId && !isLocked() ? { chatId: activeId, companyId: useAuthStore.getState().user?.companyId ?? null } : null;
}

/** Opens what a notification leads to (`notificationRoute`), or the page of something that waits. A chat opens without the record that another one was asked about. */
export function openNoticed(route: string): void {
  if (route === CHAT_PAGE) return openAskAi();
  const chatId = linkedChat(route);
  if (chatId === null) {
    router.push(route as Href);
    return;
  }
  const { askFrom, openChat } = useAssistantStore.getState();
  askFrom(null, null);
  openChat(chatId);
  showChat();
}
