import { fireEvent, render, screen } from '@testing-library/react';
import { useState } from 'react';
import { describe, expect, it } from 'vitest';
import { emptyDraft } from '@/lib/comment-outbox';
import { CommentDraft } from './CommentDraft';

function Draft() {
  const [value, setValue] = useState(emptyDraft());
  return <CommentDraft value={value} onChange={setValue} />;
}

const named = (name: string, size = 3) => {
  const file = new File(['abc'], name);
  Object.defineProperty(file, 'size', { value: size });
  return file;
};
const choose = (...files: File[]) => fireEvent.change(screen.getByLabelText('Attach files'), { target: { files } });

describe('CommentDraft', () => {
  it('takes a note and files, and lets a chosen file be removed', () => {
    render(<Draft />);
    fireEvent.change(screen.getByLabelText('Comment'), { target: { value: 'Two boxes were wet' } });
    expect(screen.getByLabelText('Comment')).toHaveValue('Two boxes were wet');

    choose(named('photo.jpg'), named('quote.pdf'));
    expect(screen.getByText('photo.jpg')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Remove photo.jpg' }));
    expect(screen.queryByText('photo.jpg')).not.toBeInTheDocument();
    expect(screen.getByText('quote.pdf')).toBeInTheDocument();
  });

  it.each([
    ['a file over 15 MB', named('video.mp4', 16 * 1024 * 1024), 'video.mp4 is larger than 15 MB.'],
    ['a program', named('setup.EXE'), 'setup.EXE is a program or script and cannot be attached.'],
    ['an empty file', named('nothing.txt', 0), 'nothing.txt is empty.'],
  ])('refuses %s with a message', (_what, file, message) => {
    render(<Draft />);
    choose(file);
    expect(screen.getByRole('alert')).toHaveTextContent(message);
    expect(screen.queryByRole('button', { name: `Remove ${file.name}` })).not.toBeInTheDocument();
  });

  it('refuses an 11th file', () => {
    render(<Draft />);
    choose(...Array.from({ length: 11 }, (_, index) => named(`f${index + 1}.pdf`)));
    expect(screen.getByRole('alert')).toHaveTextContent('A comment can have up to 10 files.');
    expect(screen.getAllByRole('button', { name: /^Remove / })).toHaveLength(10);
    expect(screen.queryByText('f11.pdf')).not.toBeInTheDocument();
  });
});
