import { beforeEach, describe, expect, it } from 'vitest';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { latency } from '../api/hr-api';
import { TODAY } from '../data/sample';
import { SampleApp } from '../SampleApp';
import * as server from './notice-stand-in';
import { blocksOf, openPlaces } from './notice-text';

function open(query = '') {
  render(
    <QueryClientProvider client={new QueryClient()}>
      <MemoryRouter initialEntries={[`/hr/settings/privacy-notice${query}`]}><Routes><Route path="/hr/*" element={<SampleApp />} /></Routes></MemoryRouter>
    </QueryClientProvider>,
  );
  return userEvent.setup();
}
const button = (name: string | RegExp) => screen.findByRole('button', { name });
const dialog = async () => within(await screen.findByRole('dialog'));
const finished = (bankText?: string) => {
  const { version: _version, ...draft } = server.notice().draft!;
  server.saveDraft({ ...draft, bankText: bankText ?? server.notice().current!.bankText });
};

beforeEach(() => { latency.save = 0; server.resetNotice(); });

describe('the text', () => {
  it('knows headings and open places', () => {
    expect(blocksOf('# Why\nTo pay you.\nAnd to plan.\n\nNothing else.')).toEqual([
      { heading: true, text: 'Why' }, { heading: false, text: 'To pay you.\nAnd to plan.' }, { heading: false, text: 'Nothing else.' },
    ]);
    expect(openPlaces('Ask [[name]] or [[name]].', null, 'By [[')).toEqual(['name', 'an empty place']);
  });

  it('cannot be published with an open place, and says which one', async () => {
    const user = open();
    expect(await button('Publish')).toBeDisabled();
    expect(screen.getByText('Fill in: name of the payment service.')).toBeInTheDocument();
    await user.click(await button('Edit draft'));
    const text = await screen.findByLabelText('Bank text in English');
    await user.clear(text);
    await user.type(text, 'Only for the salary.');
    await user.click(await button('Save draft'));
    expect(await screen.findByText('Ready to publish')).toBeInTheDocument();
    expect(await button('Publish')).toBeEnabled();
  });

  it('starts empty, with nothing in force', async () => {
    server.resetNotice('nothing');
    open();
    expect(await screen.findByText('No notice is in force')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Publish' })).not.toBeInTheDocument();
  });
});

describe('versions', () => {
  it('publishing says that everybody reads it again, and that the yes for the account stays', async () => {
    finished();
    const user = open();
    await user.click(await button('Publish'));
    const box = await dialog();
    expect(box.getByText('Everybody has to read it')).toBeInTheDocument();
    expect(box.getByText('The answers about the bank account stay')).toBeInTheDocument();
    await user.click(box.getByRole('button', { name: 'Publish' }));
    await waitFor(() => expect(server.notice().current).toMatchObject({ version: 3, bankVersion: 1 }));
    expect(server.noticePeople('NOT_YET')).toHaveLength(server.noticePeople('ALL').length);
    expect(server.noticePeople('NO_BANK_YES')).toHaveLength(1);
  });

  it('a new bank text asks for the yes again', () => {
    finished('Another payment service.');
    expect(server.publish(TODAY).bankVersion).toBe(2);
    expect(server.noticePeople('NO_BANK_YES')).toHaveLength(server.noticePeople('ALL').length);
  });

  it('only one can wait, and it can be taken back', async () => {
    finished();
    server.publish('2027-01-04');
    const user = open();
    await user.click(await button('Take back version 3'));
    await user.click((await dialog()).getByRole('button', { name: 'Take it back' }));
    expect(await screen.findByText('Ready to publish')).toBeInTheDocument();
    expect(server.notice().coming).toBeNull();
    server.publish('2027-01-04');
    server.saveDraft({ ...server.notice().current! });
    expect(() => server.publish(TODAY)).toThrow(/coming already/);
    expect(() => server.takeBack('n3')).toThrow(/draft already/);
  });
});

describe('who has read it', () => {
  it('filters, and never calls it consent', async () => {
    const user = open('?view=Who+has+read+it');
    expect(await screen.findByText('Deepa Venkataraman')).toBeInTheDocument();
    await user.click(screen.getByRole('combobox', { name: 'Answer' }));
    await user.click(await screen.findByRole('option', { name: 'Not read yet' }));
    expect(await screen.findByText('Mohammed Irfan')).toBeInTheDocument();
    await waitFor(() => expect(screen.queryByText('Deepa Venkataraman')).not.toBeInTheDocument());
    expect(document.body.textContent).not.toMatch(/consent/i);
  });

  it('a signature on paper counts for the version that was signed', async () => {
    const user = open('?view=Who+has+read+it&show=NOT_YET');
    await user.click(await button('Signed on paper: Mohammed Irfan'));
    const box = await dialog();
    await user.click(box.getByRole('checkbox'));
    await user.click(box.getByRole('button', { name: 'Save' }));
    expect(await box.findByText(/Tick the notice/)).toBeInTheDocument();
    await user.click(box.getByRole('checkbox'));
    await user.click(box.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(screen.queryByText('Mohammed Irfan')).not.toBeInTheDocument());
    server.signedOnPaper({ employeeId: 'EMP-00014', noticeId: 'n1', notice: true, bank: 'YES', signedOn: '2026-09-02' });
    // The old version is recorded, the new one is still to read. The bank text is the same, so that yes holds.
    expect(server.noticePeople('NOT_YET')).toMatchObject([{ employeeId: 'EMP-00014', version: 1, bank: 'YES' }]);
    expect(() => server.signedOnPaper({ employeeId: 'EMP-00014', noticeId: 'n2', notice: true, bank: null, signedOn: '2026-11-01' })).toThrow(/was published on/);
  });
});
