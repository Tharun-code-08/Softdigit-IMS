import { sectionLayout } from '@/components/kit/section-layout';

export const unstable_settings = { initialRouteName: 'index' };

export default sectionLayout({
  index: 'Settings',
  security: 'Security',
  password: 'Password',
  devices: 'Notification devices',
  'app-lock': 'App lock',
  phone: 'Mobile number',
  notifications: 'Notification preferences',
  business: 'Business details',
  'delete-account': 'Delete my account',
});
