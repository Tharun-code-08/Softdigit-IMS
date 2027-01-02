import { PaperPagesService } from './paper-pages.service';

const jpeg = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff]), Buffer.alloc(8)]);
const pdf = Buffer.from('%PDF-1.7');
const photo = { kind: 'image' as const, mediaType: 'image/jpeg' as const, data: jpeg.toString('base64'), name: 'bill.jpg' };
const document = { kind: 'pdf' as const, mediaType: 'application/pdf' as const, data: pdf.toString('base64'), name: 'bill.pdf' };

function build() {
  const files = new Map<string, Buffer>();
  const storage = {
    writeBuffer: jest.fn(async (key: string, content: Buffer) => void files.set(key, content)),
    readBuffer: jest.fn(async (key: string) => {
      const content = files.get(key);
      if (!content) throw new Error('not found');
      return content;
    }),
    deleteObject: jest.fn(async (key: string) => void files.delete(key)),
  };
  return { files, storage, pages: new PaperPagesService(storage as never) };
}

describe('the pages of a paper', () => {
  it('lie in the folder of the company, and come back as they were sent', async () => {
    const h = build();
    const keys = h.pages.keysFor('c1', 'a1', [photo, document]);
    expect(keys).toEqual(['tenant-c1/ai-papers/a1/1.jpg', 'tenant-c1/ai-papers/a1/2.pdf']);
    await h.pages.keep('c1', keys, [photo, document]);
    expect(h.storage.writeBuffer).toHaveBeenCalledWith(keys[0], jpeg, { companyId: 'c1', contentType: 'image/jpeg' });
    expect(await h.pages.read(keys, ['bill.jpg', 'bill.pdf'])).toEqual([photo, document]);
  });

  it('are not read when one of them is gone', async () => {
    await expect(build().pages.read(['tenant-c1/ai-papers/a1/1.jpg'], ['bill.jpg'])).rejects.toThrow('not found');
  });

  it('go one by one, and it is said when one could not', async () => {
    const h = build();
    const keys = h.pages.keysFor('c1', 'a1', [photo, photo]);
    await h.pages.keep('c1', keys, [photo, photo]);
    h.storage.deleteObject.mockRejectedValueOnce(new Error('later'));
    expect(await h.pages.remove(keys)).toBe(false);
    expect([...h.files.keys()]).toEqual([keys[0]]);
    expect(await h.pages.remove(keys)).toBe(true);
    expect(h.files.size).toBe(0);
  });
});
