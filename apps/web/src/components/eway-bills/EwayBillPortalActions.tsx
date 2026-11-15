import { useState } from 'react';
import { toast } from 'sonner';
import { Send, Truck, XCircle } from '@/components/ui/icons';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import {
  canCancelOnPortal,
  EWB_CANCEL_REASONS,
  EWB_VEHICLE_REASONS,
  type EwayBill,
  type EwbCancelReason,
  type EwbVehicleReason,
  useCancelEwayBillOnPortal,
  useGenerateEwayBillOnPortal,
  useUpdateEwayBillVehicle,
} from '@/hooks/use-eway-bills';
import { getApiErrorMessage } from '@/lib/api-error';
import { PLACE_OF_SUPPLY_STATES } from '@/lib/gst-states';

const selectClass = 'h-9 w-full rounded-md border border-input bg-background px-2 text-sm';
const testNote = 'rounded-md border border-amber-300/60 bg-amber-50 p-2 text-xs text-amber-900 dark:border-amber-500/30 dark:bg-amber-500/10 dark:text-amber-200';

/**
 * An e-way bill's actions on the GST portal (accounting roadmap 4.5b): generating a draft there when its shop's GSTIN
 * does so, and for a bill generated there, changing its vehicle (Part B) and cancelling it (within 24 hours).
 * Nothing for bills whose number was recorded by hand.
 */
export function EwayBillPortalActions({ bill, onDone }: { bill: EwayBill; onDone: () => void }) {
  if (bill.status === 'DRAFT' && bill.portal?.enabled) return <GenerateOnPortal bill={bill} onDone={onDone} />;
  if (bill.status === 'GENERATED' && bill.provider) return <PortalBill bill={bill} onDone={onDone} />;
  return null;
}

function GenerateOnPortal({ bill, onDone }: { bill: EwayBill; onDone: () => void }) {
  const generate = useGenerateEwayBillOnPortal();
  const onGenerate = () =>
    generate.mutate(bill.id, {
      onSuccess: (generated) => {
        toast.success(`E-way bill ${generated.ewayBillNumber} generated on the GST portal`);
        onDone();
      },
      onError: (e) => toast.error(getApiErrorMessage(e, 'The GST portal did not generate the e-way bill')),
    });
  return (
    <div className="space-y-2 rounded-lg border border-border p-3" data-testid="ewb-portal-generate">
      <p className="text-xs text-muted-foreground">
        {bill.portal?.gstin} generates e-way bills on the GST portal: it issues the number and validity. The bill needs both addresses with PIN
        codes, HSN codes, the distance and the vehicle (by road).
      </p>
      {bill.portal?.testOnly ? <p className={testNote}>The mock GST portal issues test e-way bills: not valid for moving goods.</p> : null}
      <Button className="w-full" onClick={onGenerate} disabled={generate.isPending}>
        <Send className="mr-2 h-4 w-4" />
        {generate.isPending ? 'Generating…' : 'Generate on the GST portal'}
      </Button>
    </div>
  );
}

function PortalBill({ bill, onDone }: { bill: EwayBill; onDone: () => void }) {
  const updateVehicle = useUpdateEwayBillVehicle();
  const cancel = useCancelEwayBillOnPortal();
  const [vehicleNumber, setVehicleNumber] = useState('');
  const [place, setPlace] = useState('');
  const [state, setState] = useState(bill.fromGstin?.slice(0, 2) ?? '');
  const [vehicleReason, setVehicleReason] = useState<EwbVehicleReason>('BREAKDOWN');
  const [vehicleRemark, setVehicleRemark] = useState('');
  const [cancelReason, setCancelReason] = useState<EwbCancelReason>('DATA_ENTRY_MISTAKE');
  const [cancelRemark, setCancelRemark] = useState('');
  const cancellable = canCancelOnPortal(bill);

  const onUpdateVehicle = () =>
    updateVehicle.mutate(
      { id: bill.id, vehicleNumber: vehicleNumber.trim(), fromPlace: place.trim(), fromStateCode: state, reason: vehicleReason, remark: vehicleRemark.trim() },
      {
        onSuccess: (updated) => {
          toast.success(`Vehicle changed to ${updated.vehicleNumber} on the GST portal`);
          onDone();
        },
        onError: (e) => toast.error(getApiErrorMessage(e, "The GST portal did not change the e-way bill's vehicle")),
      },
    );
  const onCancel = () =>
    cancel.mutate(
      { id: bill.id, reason: cancelReason, remark: cancelRemark.trim() },
      {
        onSuccess: () => {
          toast.success('E-way bill cancelled on the GST portal');
          onDone();
        },
        onError: (e) => toast.error(getApiErrorMessage(e, 'The GST portal did not cancel the e-way bill')),
      },
    );

  return (
    <div className="space-y-3" data-testid="ewb-portal-bill">
      {bill.provider === 'MOCK' ? <p className={testNote}>A test e-way bill from the mock GST portal: not valid for moving goods.</p> : null}
      <div className="space-y-2 rounded-lg border border-border p-3">
        <p className="text-sm font-medium">Change vehicle (Part B)</p>
        <div className="space-y-1">
          <Label htmlFor="ewb-vehicle">New vehicle number</Label>
          <Input id="ewb-vehicle" placeholder="KA01AB1234" maxLength={20} value={vehicleNumber} onChange={(e) => setVehicleNumber(e.target.value)} />
        </div>
        <div className="grid grid-cols-2 gap-2">
          <div className="space-y-1">
            <Label htmlFor="ewb-vehicle-place">Where</Label>
            <Input id="ewb-vehicle-place" maxLength={50} value={place} onChange={(e) => setPlace(e.target.value)} />
          </div>
          <div className="space-y-1">
            <Label htmlFor="ewb-vehicle-state">State</Label>
            <select id="ewb-vehicle-state" className={selectClass} value={state} onChange={(e) => setState(e.target.value)}>
              <option value="">Choose…</option>
              {PLACE_OF_SUPPLY_STATES.map((s) => (
                <option key={s.code} value={s.code}>
                  {s.name} ({s.code})
                </option>
              ))}
            </select>
          </div>
        </div>
        <div className="grid grid-cols-2 gap-2">
          <div className="space-y-1">
            <Label htmlFor="ewb-vehicle-reason">Why</Label>
            <select id="ewb-vehicle-reason" className={selectClass} value={vehicleReason} onChange={(e) => setVehicleReason(e.target.value as EwbVehicleReason)}>
              {EWB_VEHICLE_REASONS.map((r) => (
                <option key={r.value} value={r.value}>
                  {r.label}
                </option>
              ))}
            </select>
          </div>
          <div className="space-y-1">
            <Label htmlFor="ewb-vehicle-remark">Remark</Label>
            <Input id="ewb-vehicle-remark" maxLength={50} value={vehicleRemark} onChange={(e) => setVehicleRemark(e.target.value)} />
          </div>
        </div>
        <Button variant="outline" className="w-full" onClick={onUpdateVehicle} disabled={!vehicleNumber.trim() || !place.trim() || !state || !vehicleRemark.trim() || updateVehicle.isPending}>
          <Truck className="mr-2 h-4 w-4" />
          Change vehicle on the GST portal
        </Button>
      </div>
      {cancellable ? (
        <div className="space-y-2 rounded-lg border border-red-200 p-3 dark:border-red-500/30">
          <div className="grid grid-cols-2 gap-2">
            <div className="space-y-1">
              <Label htmlFor="ewb-cancel-reason">Reason</Label>
              <select id="ewb-cancel-reason" className={selectClass} value={cancelReason} onChange={(e) => setCancelReason(e.target.value as EwbCancelReason)}>
                {EWB_CANCEL_REASONS.map((r) => (
                  <option key={r.value} value={r.value}>
                    {r.label}
                  </option>
                ))}
              </select>
            </div>
            <div className="space-y-1">
              <Label htmlFor="ewb-cancel-remark">Remark</Label>
              <Input id="ewb-cancel-remark" maxLength={100} value={cancelRemark} onChange={(e) => setCancelRemark(e.target.value)} />
            </div>
          </div>
          <Button
            variant="outline"
            className="w-full border-red-200 text-red-600 hover:bg-red-50 dark:border-red-500/30 dark:text-red-400"
            onClick={onCancel}
            disabled={!cancelRemark.trim() || cancel.isPending}
          >
            <XCircle className="mr-2 h-4 w-4" />
            Cancel on the GST portal
          </Button>
        </div>
      ) : (
        <p className="text-xs text-muted-foreground">The GST portal cancels an e-way bill only within 24 hours of its generation.</p>
      )}
    </div>
  );
}
