import { payrollPortStub } from '../../../common/ledger-port/payroll-port.testing';
import { PayrollBooks } from '../books/payroll-books.service';
import { DueBooks } from './due-books';

/** For the tests of a company without books. */
export function dueBooksStub(): DueBooks {
  const port = payrollPortStub();
  return new DueBooks(new PayrollBooks(port), port);
}
