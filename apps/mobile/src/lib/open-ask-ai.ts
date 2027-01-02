import { router, type Href } from 'expo-router';
import type { AskedAbout } from '@/lib/ask-ai';
import { linkedChat } from '@/lib/notification-rules';
import { useAssistantStore } from '@/store/assistantStore';

const CHAT = '/assistant' as Href;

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

/** Opens what a notification leads to (`notificationRoute`). A chat opens without the record that another one was asked about. */
export function openNoticed(route: string): void {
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
