import { useQuery } from '@tanstack/react-query';
import { read } from '../api/stand-in';
import { setupList } from './setup-stand-in';

/**
 * GET /hr-setup-list. To connect it, call the API here and move this file to `@/hooks`. People come back from the page
 * where they entered something, so the list is asked for again each time it opens.
 */
export const useSetupList = () => useQuery({ queryKey: ['hr', 'setup-list'], queryFn: () => read(setupList), staleTime: 0, refetchOnMount: 'always', retry: false });
