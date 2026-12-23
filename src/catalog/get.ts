export type Get = (url: string) => Promise<unknown>;

/** A problem the caller can be told about as it is. */
/** `choices` is there when the words fit several assets, so that a page can offer them as buttons. */
export type Choice = { id: string; name: string; ticker: string | null; kind: string };
export class CatalogError extends Error {
  readonly choices: readonly Choice[];
  constructor(message: string, choices: readonly Choice[] = []) {
    super(message);
    this.choices = choices;
  }
}

/** Reads JSON, or what `read` makes of it, with a fixed gap between requests and a few at a time, to stay inside public limits. */
export function politeGet(gapMs: number, atOnce: number, headers: Record<string, string> = {}, read: (res: Response) => Promise<unknown> = (res) => res.json()): Get {
  let next = 0, active = 0;
  const waiting: (() => void)[] = [];
  return async (url) => {
    if (waiting.length >= 60) throw new CatalogError("Too many requests right now. Try again in a minute.");
    if (active >= atOnce) await new Promise<void>((r) => waiting.push(r));
    else active++;
    try {
      const pause = Math.max(0, next - Date.now());
      next = Math.max(next, Date.now()) + gapMs;
      if (pause) await new Promise((r) => setTimeout(r, pause));
      const res = await fetch(url, { headers, signal: AbortSignal.timeout(60_000) });
      // SEC answers 404 when it has nothing. DefiLlama answers 400.
      if (res.status === 404 || res.status === 400) throw new CatalogError("The source has no data for this asset.");
      if (!res.ok) throw new Error(`${new URL(url).host} returned ${res.status}`);
      return await read(res);
    } finally {
      const go = waiting.shift();
      if (go) go();
      else active--;
    }
  };
}

/** Keeps the newest results in memory. Requests for the same key share one load, and failures are not kept. */
export function remember<T>(max: number, ttlMs: number, load: (key: string) => Promise<T>): (key: string) => Promise<T> {
  const kept = new Map<string, { at: number; value: Promise<T> }>();
  return (key) => {
    const hit = kept.get(key);
    if (hit && Date.now() - hit.at < ttlMs) return hit.value;
    const value = load(key);
    kept.delete(key);
    kept.set(key, { at: Date.now(), value });
    value.catch(() => kept.get(key)?.value === value && kept.delete(key));
    if (kept.size > max) kept.delete(kept.keys().next().value!);
    return value;
  };
}
