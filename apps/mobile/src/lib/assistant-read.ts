/** What is read about Ask AI, under which keys. The chat reads it through hooks/use-assistant, and whoever sends a paper through lib/send-papers. */
import { api } from '@/api/client';
import type { AssistantStatus, AssistantUsage, ChatDetail, ChatOutcome, ChatPage } from '@/lib/assistant';
import type { PhotoStage } from '@/lib/chat-photos';
import { unwrapData } from '@/lib/envelope';

/**
 * Ask AI on the phone uses the same saved chats as the website. Chat text stays in memory: none of these query keys is
 * among those the app saves to disk.
 */
export const assistantKeys = {
  status: (companyId: string | null) => ['assistant', 'status', companyId] as const,
  usage: (companyId: string | null) => ['assistant', 'usage', companyId] as const,
  chats: (companyId: string | null) => ['assistant', 'chats', companyId] as const,
  chat: (companyId: string | null, chatId: string | null) => ['assistant', 'chat', companyId, chatId] as const,
};

/** An answer about whether Ask AI is there counts this long. */
export const STATUS_MS = 5 * 60_000;
/** And one about the allowance this long. */
export const USAGE_MS = 30_000;

export const fetchChat = async (chatId: string): Promise<ChatDetail> => unwrapData<ChatDetail>((await api.get(`/assistant/chats/${chatId}`)).data);
/** The person's app chats: where a new question goes, and where a lost one is looked for. */
export const fetchChats = async (): Promise<ChatPage> => unwrapData<ChatPage>((await api.get('/assistant/chats', { params: { source: 'app' } })).data);
export const fetchStatus = async (): Promise<AssistantStatus> => unwrapData<AssistantStatus>((await api.get('/assistant/status')).data);
export const fetchUsage = async (): Promise<AssistantUsage> => unwrapData<AssistantUsage>((await api.get('/assistant/usage')).data);

/** Where the turn of a question or a paper stands. */
export type TurnPlace = { id: string; chatId: string; outcome: ChatOutcome };
/** `turn`: null when the server has nothing under this key, and left out by an older server, which does not say. */
export type TurnProgress = { stage: PhotoStage; turn?: TurnPlace | null };
export const fetchProgress = async (clientKey: string): Promise<TurnProgress> => unwrapData<TurnProgress>((await api.get(`/assistant/photos/progress/${clientKey}`)).data);
