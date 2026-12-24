import { beforeEach, describe, expect, it } from 'vitest';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { latency } from '../api/hr-api';
import { TODAY } from '../data/sample';
import { fileProblem, MOST_BYTES } from './document-text';
import * as server from './document-stand-in';
import { DocumentsTab } from './DocumentsTab';

const PRIYA = 'EMP-00011';
const pdf = (name = 'letter.pdf') => new File(['%PDF-1.4'], name, { type: 'application/pdf' });

function open(employeeId = PRIYA, canChange = true) {
  render(
    <QueryClientProvider client={new QueryClient()}><DocumentsTab employeeId={employeeId} name="Priya Raman" today={TODAY} canChange={canChange} /></QueryClientProvider>,
  );
  return userEvent.setup();
}
const button = (name: string | RegExp) => screen.findByRole('button', { name });
const dialog = async () => within(await screen.findByRole('dialog'));

beforeEach(() => { latency.save = 0; server.resetDocuments(); });

describe('documents', () => {
  it('warns 30 days before a document ends, and keeps deleted ones last without a title', async () => {
    open();
    expect(await screen.findByText('Ends soon')).toBeInTheDocument();
    const rows = screen.getAllByRole('row').slice(1);
    expect(within(rows.at(-1)!).getByText('Bank proof')).toBeInTheDocument();
    expect(within(rows.at(-1)!).getByText('Deleted')).toBeInTheDocument();
    expect(within(rows.at(-1)!).queryByRole('button')).not.toBeInTheDocument();
  });

  it('adds one, and an ID proof only when the Aadhaar number is covered', async () => {
    const user = open('EMP-00002');
    await user.click(await button('Add document'));
    const box = await dialog();
    await user.click(box.getByRole('button', { name: 'Add document' }));
    expect(await box.findByText('Choose a file.')).toBeInTheDocument();
    await user.upload(box.getByLabelText('File'), pdf());
    await user.click(box.getByRole('combobox', { name: 'What it is' }));
    await user.click(await screen.findByRole('option', { name: 'ID proof' }));
    expect(box.getByText(/Take another ID than Aadhaar if the person has one/)).toBeInTheDocument();
    await user.click(box.getByRole('button', { name: 'Add document' }));
    expect(await box.findByText('Tick that the Aadhaar number is covered.')).toBeInTheDocument();
    expect(server.listDocuments('EMP-00002')).toHaveLength(0);
    await user.click(box.getByRole('checkbox', { name: /first eight digits/ }));
    await user.click(box.getByRole('button', { name: 'Add document' }));
    expect(await button('Save ID proof')).toBeInTheDocument();
  });

  it('deleting needs a reason, and takes the title and the file', async () => {
    const user = open();
    await user.click(await button(/Retail training.*(menu|actions)|(menu|actions|more).*Retail training/i));
    await user.click(await screen.findByRole('menuitem', { name: 'Delete' }));
    const box = await dialog();
    await user.click(box.getByRole('button', { name: 'Delete document' }));
    expect(await box.findByText('Write why. The reason stays in the list.')).toBeInTheDocument();
    await user.type(box.getByLabelText('Reason'), 'Added twice');
    await user.click(box.getByRole('button', { name: 'Delete document' }));
    expect(await screen.findByText(/: Added twice$/)).toBeInTheDocument();
    expect(screen.queryByText('Retail training')).not.toBeInTheDocument();
    expect(() => server.openDocument(PRIYA, 'd1')).toThrow('not there any more');
  });

  it('offers nothing to change on the own record', async () => {
    open(PRIYA, false);
    expect(await button('Open Retail training')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Add document' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /(menu|actions|more).*Retail training|Retail training.*(menu|actions)/i })).not.toBeInTheDocument();
  });

  it('never writes over what somebody else changed after the window was opened', () => {
    const [{ id, version }] = server.listDocuments(PRIYA);
    server.changeDocument(PRIYA, id, { version, title: 'New title', endsOn: null });
    expect(() => server.changeDocument(PRIYA, id, { version, title: 'Other', endsOn: null })).toThrow(/in the meantime/);
    expect(() => server.deleteDocument(PRIYA, id, 'x', version)).toThrow(/in the meantime/);
  });

  it('refuses other files and large ones, and adds one document for one window', () => {
    expect(fileProblem(new File(['x'], 'a.docx', { type: 'application/msword' }))).toMatch(/PDF, JPEG or PNG/);
    expect(fileProblem(Object.defineProperty(pdf(), 'size', { value: MOST_BYTES + 1 }))).toMatch(/larger than 5 MB/);
    const entry = { file: pdf(), kind: 'CONTRACT' as const, key: 'same' };
    server.addDocument('EMP-00002', entry);
    server.addDocument('EMP-00002', entry);
    expect(server.listDocuments('EMP-00002')).toHaveLength(1);
  });
});
