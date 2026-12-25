import { Prisma } from '@prisma/client';
import { againWhenTaken } from './employee-number';

const taken = () => new Prisma.PrismaClientKnownRequestError('taken', { code: 'P2002', clientVersion: 'x' });

describe('a number that somebody else took at the same moment', () => {
  it('asks for the next one, as often as allowed', async () => {
    const work = jest.fn().mockRejectedValueOnce(taken()).mockRejectedValueOnce(taken()).mockResolvedValue('EMP-3');
    await expect(againWhenTaken(3, work)).resolves.toBe('EMP-3');
    expect(work).toHaveBeenCalledTimes(3);
  });

  it('gives up after that, and at once for a number that somebody typed', async () => {
    const work = jest.fn().mockImplementation(() => Promise.reject(taken()));
    await expect(againWhenTaken(3, work)).rejects.toMatchObject({ code: 'P2002' });
    expect(work).toHaveBeenCalledTimes(3);
    await expect(againWhenTaken(1, work)).rejects.toMatchObject({ code: 'P2002' });
    expect(work).toHaveBeenCalledTimes(4);
  });

  it('does not repeat anything else', async () => {
    const work = jest.fn().mockRejectedValue(new Error('no database'));
    await expect(againWhenTaken(3, work)).rejects.toThrow('no database');
    expect(work).toHaveBeenCalledTimes(1);
  });
});
