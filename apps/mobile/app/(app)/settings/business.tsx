import type { Href } from 'expo-router';
import { BusinessDetailsForm } from '@/components/BusinessDetailsForm';

/** Settings › Business details: the name, GSTIN and address printed on bills. */
export default function BusinessDetailsScreen() {
  return <BusinessDetailsForm submitLabel="Save" route={'/settings' as Href} />;
}
