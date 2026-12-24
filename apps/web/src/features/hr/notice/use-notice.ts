import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { read, save } from '../api/stand-in';
import * as server from './notice-stand-in';
import type { NoticeText, PaperAnswer, PeopleFilter } from './notice-types';

/*
  The privacy notice of the company. To connect it, put the calls named in the comments in place of the stand-in and move
  this file to `@/hooks`.
*/

/** GET /hr-notice */
export const useNotice = () => useQuery({ queryKey: ['hr', 'notice'], queryFn: () => read(server.notice), retry: false });

/** GET /hr-notice/people?state=. The server sends the list in pages, so this becomes an infinite query. */
export const useNoticePeople = (filter: PeopleFilter | 'ALL') =>
  useQuery({ queryKey: ['hr', 'notice', 'people', filter], queryFn: () => read(() => server.noticePeople(filter)), retry: false });

function useNoticeMutation<T>(work: (input: T) => unknown) {
  const queryClient = useQueryClient();
  return useMutation({ mutationFn: (input: T) => save(() => work(input)), onSuccess: () => queryClient.invalidateQueries({ queryKey: ['hr', 'notice'] }) });
}

/** PUT /hr-notice/draft */
export const useSaveNoticeDraft = () => useNoticeMutation((text: NoticeText) => server.saveDraft(text));
/** POST /hr-notice/publish */
export const usePublishNotice = () => useNoticeMutation((from: string) => server.publish(from));
/** POST /hr-notice/:id/take-back */
export const useTakeBackNotice = () => useNoticeMutation((id: string) => server.takeBack(id));
/** POST /hr-notice/paper */
export const useSignedOnPaper = () => useNoticeMutation((answer: PaperAnswer) => server.signedOnPaper(answer));
