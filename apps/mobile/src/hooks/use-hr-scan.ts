import { useEffect, useRef, useState } from 'react';
import { dropPicked, pickPdf, pickPhoto, type Picked, type PickedFile } from '@/lib/hr/pick-file';

/**
 * The scan of a paper in a form: a photo or a PDF, for components/hr/HrFileField. `field`: where the form keeps it, such as
 * `form.field('file')` of hooks/use-hr-form. It stands in the component that opens the window and not inside the window,
 * which is put away while the app is locked: taking a photo can take longer than that. The app's own copy of a photo goes
 * with this component.
 */
export function useHrScan({ value, onChange, error }: { value: PickedFile | null; onChange: (file: PickedFile | null) => void; error?: string }) {
  const [problem, setProblem] = useState('');
  const [picking, setPicking] = useState(false);
  const latest = useRef(value);
  latest.current = value;
  const isHere = useRef(true);
  useEffect(() => {
    isHere.current = true;
    return () => {
      isHere.current = false;
      dropPicked(latest.current);
    };
  }, []);

  async function pick(from: () => Promise<Picked>): Promise<void> {
    setPicking(true);
    setProblem('');
    const picked = await from();
    if (!isHere.current) {
      if (picked && 'file' in picked) dropPicked(picked.file);
      return;
    }
    setPicking(false);
    if (!picked) return;
    if ('problem' in picked) {
      setProblem(picked.problem);
      return;
    }
    dropPicked(latest.current);
    onChange(picked.file);
  }

  return {
    file: value,
    picking,
    error: problem || error,
    takePhoto: () => void pick(() => pickPhoto('camera')),
    choosePhoto: () => void pick(() => pickPhoto('gallery')),
    choosePdf: () => void pick(pickPdf),
  };
}
