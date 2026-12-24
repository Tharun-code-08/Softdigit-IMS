import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { HrError, hrApi } from './hr-api';

type Api = typeof hrApi;
type Result<K extends keyof Api> = Awaited<ReturnType<Api[K]>>;

/** Reads through TanStack Query: `useHr('requests')`, `useHr('attendanceMonth', month)`. */
export function useHr<K extends keyof Api>(name: K, ...args: Parameters<Api[K]>) {
  return useQuery<Result<K>>({
    queryKey: ['hr', name, ...args],
    queryFn: () => (hrApi[name] as (...input: unknown[]) => Promise<Result<K>>)(...args),
    retry: false,
  });
}

/**
 * Saves, then reloads what is on screen. A refusal that names a field is left to the form
 * (`fieldErrors`); any other refusal is said in a toast, so nothing fails in silence.
 */
export function useHrSave<K extends keyof Api>(name: K, { done }: { done?: string } = {}) {
  const queryClient = useQueryClient();
  const mutation = useMutation<Result<K>, Error, Parameters<Api[K]>[0]>({
    mutationFn: (input) => (hrApi[name] as (input: unknown) => Promise<Result<K>>)(input),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ['hr'] });
      if (done) toast.success(done);
    },
    onError: (error) => {
      if (!(error instanceof HrError && error.field)) toast.error(error.message);
    },
  });
  const { error } = mutation;
  const fieldError = (field: string) => (error instanceof HrError && error.field === field ? error.message : null);
  /** Turns the save button off until the marked field changes; call `reset` when it does. */
  const blocked = error instanceof HrError && Boolean(error.field);
  return { ...mutation, busy: mutation.isPending, blocked, fieldError };
}
