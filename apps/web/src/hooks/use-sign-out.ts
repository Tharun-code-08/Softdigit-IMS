import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useQueryClient } from '@tanstack/react-query';
import { api } from '@/api/client';
import { resetClientSessionState } from '@/lib/reset-session-state';
import { useAuthStore } from '@/store/authStore';

/** Signs out of the server and of this browser, then opens the sign-in page. */
export function useSignOut() {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const clear = useAuthStore((s) => s.clear);
  const [signingOut, setSigningOut] = useState(false);

  async function signOut() {
    if (signingOut) return;
    setSigningOut(true);
    try { await api.post('/auth/logout'); } catch { /* best-effort server logout */ }
    delete api.defaults.headers.common.Authorization;
    resetClientSessionState(queryClient);
    clear();
    navigate('/login', { replace: true });
  }
  return { signOut, signingOut };
}
