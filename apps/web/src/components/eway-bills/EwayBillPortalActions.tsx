import { useState } from 'react';
import { toast } from 'sonner';
import { Send, Truck, XCircle } from '@/components/ui/icons';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import {
  canCancelOnPortal,
  canExtendOnPortal,
  EWB_CANCEL_REASONS,
  EWB_EXTENSION_REASONS,
  EWB_VEHICLE_REASONS,
  type EwayBill,
  type EwbCancelReason,
  type EwbExtensionReason,
  type EwbVehicleReason,
  useCancelEwayBillOnPortal,
  useExtendEwayBill,
  useGenerateEwayBillOnPortal,
  useUpdateEwayBillVehicle,
  useUpdateEwayTransporter,
} from '@/hooks/use-eway-bills';
import { getApiErrorMessage } from '@/lib/api-error';
import { PLACE_OF_SUPPLY_STATES } from '@/lib/gst-states';

const selectClass = 'h-9 w-full rounded-md border border-input bg-background px-2 text-sm';
const testNote = 'rounded-md border border-amber-300/60 bg-amber-50 p-2 text-xs text-amber-900 dark:border-amber-500/30 dark:bg-amber-500/10 dark:text-amber-200';

/**
 * An e-way bill's actions on the GST portal (accounting roadmap 4.5b, 4.5c): generating a draft there when its shop's
 * GSTIN does so, and for a bill generated there, changing its vehicle (Part B) or transporter, extending its validity
 * (within 8 hours of its expiry) and cancelling it (within 24 hours). Nothing for bills whose number was recorded by
 * hand.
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
      <ChangeTransporter bill={bill} onDone={onDone} />
      {canExtendOnPortal(bill) ? <ExtendValidity bill={bill} onDone={onDone} /> : null}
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

function ChangeTransporter({ bill, onDone }: { bill: EwayBill; onDone: () => void }) {
  const update = useUpdateEwayTransporter();
  const [transporterId, setTransporterId] = useState('');
  const [transporterName, setTransporterName] = useState('');
  const onChange = () =>
    update.mutate(
      { id: bill.id, transporterId: transporterId.trim().toUpperCase(), transporterName: transporterName.trim() || undefined },
      {
        onSuccess: () => {
          toast.success('Transporter changed on the GST portal');
          onDone();
        },
        onError: (e) => toast.error(getApiErrorMessage(e, 'The GST portal did not change the transporter')),
      },
    );
  return (
    <div className="space-y-2 rounded-lg border border-border p-3" data-testid="ewb-portal-transporter">
      <p className="text-sm font-medium">Change transporter</p>
      <div className="grid grid-cols-2 gap-2">
        <div className="space-y-1">
          <Label htmlFor="ewb-transporter-id">Transporter ID / GSTIN</Label>
          <Input id="ewb-transporter-id" maxLength={15} value={transporterId} onChange={(e) => setTransporterId(e.target.value)} />
        </div>
        <div className="space-y-1">
          <Label htmlFor="ewb-transporter-name">Name</Label>
          <Input id="ewb-transporter-name" maxLength={100} value={transporterName} onChange={(e) => setTransporterName(e.target.value)} />
        </div>
      </div>
      <Button variant="outline" className="w-full" onClick={onChange} disabled={transporterId.trim().length !== 15 || update.isPending}>
        Change transporter on the GST portal
      </Button>
    </div>
  );
}

function ExtendValidity({ bill, onDone }: { bill: EwayBill; onDone: () => void }) {
  const extend = useExtendEwayBill();
  const [distance, setDistance] = useState('');
  const [place, setPlace] = useState('');
  const [state, setState] = useState(bill.fromGstin?.slice(0, 2) ?? '');
  const [pincode, setPincode] = useState('');
  const [moving, setMoving] = useState(true);
  const [vehicleNumber, setVehicleNumber] = useState(bill.vehicleNumber ?? '');
  const [transitType, setTransitType] = useState<'ROAD' | 'WAREHOUSE' | 'OTHERS'>('WAREHOUSE');
  const [reason, setReason] = useState<EwbExtensionReason>('TRANSHIPMENT');
  const [remark, setRemark] = useState('');
  const onExtend = () =>
    extend.mutate(
      {
        id: bill.id,
        remainingDistance: Number(distance),
        fromPlace: place.trim(),
        fromStateCode: state,
        fromPincode: pincode.trim(),
        reason,
        remark: remark.trim(),
        consignmentStatus: moving ? 'IN_MOVEMENT' : 'IN_TRANSIT',
        ...(moving ? { vehicleNumber: vehicleNumber.trim() } : { transitType }),
      },
      {
        onSuccess: () => {
          toast.success('Validity extended on the GST portal');
          onDone();
        },
        onError: (e) => toast.error(getApiErrorMessage(e, "The GST portal did not extend the e-way bill's validity")),
      },
    );
  const ready = Number(distance) >= 1 && place.trim() && state && /^[1-9]\d{5}$/.test(pincode.trim()) && remark.trim() && (moving ? vehicleNumber.trim() : true);
  return (
    <div className="space-y-2 rounded-lg border border-amber-300/60 p-3 dark:border-amber-500/30" data-testid="ewb-portal-extend">
      <p className="text-sm font-medium">Extend validity</p>
      <p className="text-xs text-muted-foreground">It expires {bill.validUpto ? new Date(bill.validUpto).toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short' }) : ''}; the portal extends it from 8 hours before to 8 hours after.</p>
      <div className="grid grid-cols-2 gap-2">
        <div className="space-y-1">
          <Label htmlFor="ewb-extend-distance">Km still to go</Label>
          <Input id="ewb-extend-distance" inputMode="numeric" value={distance} onChange={(e) => setDistance(e.target.value.replace(/\D/g, ''))} />
        </div>
        <div className="space-y-1">
          <Label htmlFor="ewb-extend-pincode">PIN code where the goods are</Label>
          <Input id="ewb-extend-pincode" inputMode="numeric" maxLength={6} value={pincode} onChange={(e) => setPincode(e.target.value.replace(/\D/g, ''))} />
        </div>
        <div className="space-y-1">
          <Label htmlFor="ewb-extend-place">Place</Label>
          <Input id="ewb-extend-place" maxLength={50} value={place} onChange={(e) => setPlace(e.target.value)} />
        </div>
        <div className="space-y-1">
          <Label htmlFor="ewb-extend-state">State</Label>
          <select id="ewb-extend-state" className={selectClass} value={state} onChange={(e) => setState(e.target.value)}>
            <option value="">Choose…</option>
            {PLACE_OF_SUPPLY_STATES.map((s) => (
              <option key={s.code} value={s.code}>
                {s.name} ({s.code})
              </option>
            ))}
          </select>
        </div>
      </div>
      <div className="flex gap-4 text-sm">
        <label className="flex items-center gap-1">
          <input type="radio" name="ewb-extend-status" checked={moving} onChange={() => setMoving(true)} /> Moving
        </label>
        <label className="flex items-center gap-1">
          <input type="radio" name="ewb-extend-status" checked={!moving} onChange={() => setMoving(false)} /> Held in transit
        </label>
      </div>
      {moving ? (
        <div className="space-y-1">
          <Label htmlFor="ewb-extend-vehicle">Vehicle number</Label>
          <Input id="ewb-extend-vehicle" maxLength={20} value={vehicleNumber} onChange={(e) => setVehicleNumber(e.target.value)} />
        </div>
      ) : (
        <div className="space-y-1">
          <Label htmlFor="ewb-extend-transit">Held at</Label>
          <select id="ewb-extend-transit" className={selectClass} value={transitType} onChange={(e) => setTransitType(e.target.value as 'ROAD' | 'WAREHOUSE' | 'OTHERS')}>
            <option value="WAREHOUSE">A warehouse</option>
            <option value="ROAD">The road</option>
            <option value="OTHERS">Elsewhere</option>
          </select>
        </div>
      )}
      <div className="grid grid-cols-2 gap-2">
        <div className="space-y-1">
          <Label htmlFor="ewb-extend-reason">Why</Label>
          <select id="ewb-extend-reason" className={selectClass} value={reason} onChange={(e) => setReason(e.target.value as EwbExtensionReason)}>
            {EWB_EXTENSION_REASONS.map((r) => (
              <option key={r.value} value={r.value}>
                {r.label}
              </option>
            ))}
          </select>
        </div>
        <div className="space-y-1">
          <Label htmlFor="ewb-extend-remark">Remark</Label>
          <Input id="ewb-extend-remark" maxLength={50} value={remark} onChange={(e) => setRemark(e.target.value)} />
        </div>
      </div>
      <Button variant="outline" className="w-full" onClick={onExtend} disabled={!ready || extend.isPending}>
        Extend on the GST portal
      </Button>
    </div>
  );
}
