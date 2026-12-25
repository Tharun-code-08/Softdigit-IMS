/** Work that waits for its turn: with the same key one after the other, in this server process. One that fails does not stop the next. */
export class Turns {
  /** The last work of each key. */
  private readonly last = new Map<string, Promise<unknown>>();

  async take<T>(key: string, work: () => Promise<T>): Promise<T> {
    const done = (this.last.get(key) ?? Promise.resolve()).then(work);
    const turn = done.catch(() => undefined);
    this.last.set(key, turn);
    try {
      return await done;
    } finally {
      if (this.last.get(key) === turn) this.last.delete(key);
    }
  }
}

/** Fails when the work takes longer. The work itself cannot be stopped, and may still end. */
export async function within<T>(milliseconds: number, work: Promise<T>): Promise<T> {
  let timer: NodeJS.Timeout | undefined;
  const late = new Promise<never>((_, refuse) => {
    timer = setTimeout(() => refuse(new Error(`No answer within ${milliseconds / 1000} seconds`)), milliseconds);
  });
  try {
    return await Promise.race([work, late]);
  } finally {
    clearTimeout(timer);
  }
}
