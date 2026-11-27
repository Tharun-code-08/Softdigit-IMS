import { Redirect, type Href } from 'expo-router';
import { useAuthStore } from '@/store/authStore';
import { startRoute } from '@/lib/auth/start-route';

export default function Index() {
  const accessToken = useAuthStore((s) => s.accessToken);
  const user = useAuthStore((s) => s.user);
  return <Redirect href={startRoute(accessToken, user) as Href} />;
}
