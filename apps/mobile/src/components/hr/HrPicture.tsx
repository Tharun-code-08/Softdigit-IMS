import { HrNoScreenshots } from '@/components/hr/HrParts';
import { PictureSheet } from '@/components/PictureSheet';
import type { HrFile } from '@/lib/hr/file-kinds';

/** A picture of the staff from the memory, never from a file. */
export { Picture as HrPicture } from '@/components/PictureSheet';

/** A picture that `open` of hooks/use-hr-files gave back. No screenshot can be taken of it. */
export function HrPictureSheet({ title, note, file, onClose }: { title: string; /** Such as that opening it was recorded. */ note?: string; file: HrFile; onClose: () => void }) {
  return (
    <PictureSheet title={title} note={note} file={file} onClose={onClose}>
      <HrNoScreenshots />
    </PictureSheet>
  );
}
