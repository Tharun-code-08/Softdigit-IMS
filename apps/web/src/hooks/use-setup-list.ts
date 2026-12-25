import { useQuery } from '@tanstack/react-query';
import { api } from '@/api/client';
import { apiData } from '@/lib/api-data';
import { isOff } from './use-employee-job';

export type SetupGroup = 'PEOPLE' | 'ATTENDANCE' | 'LEAVE';
/** `MISSING` has to be done before the part starts. `LOOK` is worth a look and stops nothing. */
export type SetupState = 'DONE' | 'MISSING' | 'LOOK';
/** The server writes `text`, and knows the page where the thing is entered. */
export type SetupLine = { key: string; group: SetupGroup; state: SetupState; count: number; text: string; to: string };

/**
 * What HR has entered and what is missing; null while SoftDigit has not switched it on for the company. People come back
 * from the page where they entered something, so it is asked for again each time the list opens.
 */
export function useSetupList() {
  const query = useQuery({
    queryKey: ['hr-setup-list'],
    queryFn: async () => {
      try {
        return apiData(await api.get('/hr-setup-list')) as SetupLine[];
      } catch (error: unknown) {
        if (isOff(error)) return null;
        throw error;
      }
    },
    staleTime: 0,
    refetchOnMount: 'always',
  });
  return { ...query, isError: query.isLoadingError };
}
