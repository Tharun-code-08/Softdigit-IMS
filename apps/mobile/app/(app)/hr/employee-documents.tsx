import { HrDocuments } from '@/components/hr/HrDocuments';
import { HrEmployeePage } from '@/components/hr/HrEmployeePage';

/** The papers in the record of one person, by their `id`. */
export default function HrEmployeeDocumentsScreen() {
  return (
    <HrEmployeePage needs="employee:private" refused="Documents are for the Owner, HR and whoever the Owner lets see bank and ID numbers.">
      {(employee) => <HrDocuments employee={employee} />}
    </HrEmployeePage>
  );
}
