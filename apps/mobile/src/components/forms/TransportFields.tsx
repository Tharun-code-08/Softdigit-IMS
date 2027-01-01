import type { FieldOf } from '@/components/forms/field-of';
import { TextField } from '@/components/kit/Fields';
import type { TransportForm } from '@/lib/eway-bill';

/** How the goods of an e-way bill travel. `field`: that of the form (hooks/use-create-form, hooks/use-edit-form). */
export function TransportFields({ field }: { field: (name: keyof TransportForm) => FieldOf<string> }) {
  return (
    <>
      <TextField label="Vehicle number" {...field('vehicleNumber')} autoCapitalize="characters" autoCorrect={false} placeholder="KA01AB1234" />
      <TextField label="Distance (km)" {...field('distanceKm')} keyboardType="number-pad" placeholder="1 to 4000" />
      <TextField label="Transporter name (optional)" {...field('transporterName')} maxLength={100} />
      <TextField label="Transporter GSTIN (optional)" {...field('transporterGstin')} autoCapitalize="characters" autoCorrect={false} maxLength={15} />
    </>
  );
}
