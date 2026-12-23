import type { Sender } from "./push.ts";

/** One browser: which numbers it follows, each with the end of the newest period it has seen. */
export type Follower = { ends: Record<string, string>; renewed: string; sent?: string };
export type Followers = Record<string, Follower>;

export type FollowOptions = {
  sender: Sender;
  /** The end of the newest period for a source id. Throws when the source does not answer or does not exist. */
  newest: (id: string) => Promise<string>;
  load: () => Followers | undefined;
  save: (all: Followers) => void;
  now?: () => Date;
  most?: number;
};

export const MOST_IDS = 30;
/** A browser that has not opened the app for this long is forgotten. */
const FORGET_DAYS = 180;
/** Messages go out in these hours (UTC): afternoon in Europe, morning in America, evening in Asia. */
const FROM_HOUR = 13, TO_HOUR = 16;

const settle = async <T, R>(items: T[], run: (item: T) => Promise<R>): Promise<PromiseSettledResult<R>[]> => {
  const results: PromiseSettledResult<R>[] = [];
  for (let i = 0; i < items.length; i += 4) results.push(...(await Promise.allSettled(items.slice(i, i + 4).map(run))));
  return results;
};

/** Knows which browsers follow which numbers. It never learns a reason, a limit or a status. */
export function makeFollow(o: FollowOptions) {
  const now = o.now ?? (() => new Date()), day = () => now().toISOString().slice(0, 10);
  const all = new Map(Object.entries(o.load() ?? {}));
  const save = () => o.save(Object.fromEntries(all));
  let busy = false;

  return {
    key: o.sender.publicKey,

    /** Replaces what this browser follows. Returns the ids that have numbers, or why the browser cannot be followed. */
    async follow(address: string, ends: Record<string, string>): Promise<{ ids: string[] } | "full" | "refused" | "nothing"> {
      const ids = Object.keys(ends).slice(0, MOST_IDS), found = await settle(ids, o.newest);
      const good = ids.filter((_, i) => found[i]!.status === "fulfilled"), before = all.get(address);
      if (!good.length) return "nothing";
      if (!before) {
        if (all.size >= (o.most ?? 5000)) return "full";
        // The first message says that it works. An address that cannot get it is not kept.
        if ((await o.sender.send(address)) !== "sent") return "refused";
      }
      all.set(address, { ends: Object.fromEntries(good.map((id) => [id, ends[id]!])), renewed: day(), ...(before?.sent ? { sent: before.sent } : {}) });
      save();
      return { ids: good };
    },

    stop(address: string): void {
      if (all.delete(address)) save();
    },

    /** Wakes every browser that follows a number which has a newer period. At most one message a day each. */
    async tick(): Promise<{ sent: number; gone: number; failed: number }> {
      const count = { sent: 0, gone: 0, failed: 0 }, hour = now().getUTCHours();
      if (busy || hour < FROM_HOUR || hour >= TO_HOUR) return count;
      busy = true;
      try {
        const old = new Date(now().getTime() - FORGET_DAYS * 86_400_000).toISOString().slice(0, 10);
        for (const [address, f] of all) if (f.renewed < old) all.delete(address);
        const ids = [...new Set([...all.values()].flatMap((f) => Object.keys(f.ends)))], found = await settle(ids, o.newest);
        const newest = new Map(ids.flatMap((id, i) => { const f = found[i]!; return f.status === "fulfilled" ? [[id, f.value] as const] : []; }));
        const due = [...all].filter(([, f]) => f.sent !== day() && Object.entries(f.ends).some(([id, end]) => (newest.get(id) ?? "") > end));
        await settle(due, async ([address, f]) => {
          const result = await o.sender.send(address);
          count[result]++;
          // Turned off or changed while the message was on its way: the newer choice stays.
          if (all.get(address) !== f) return;
          if (result === "gone") all.delete(address);
          // A failed message is tried again in an hour, because the old ends stay.
          if (result === "sent") all.set(address, { ...f, sent: day(), ends: Object.fromEntries(Object.entries(f.ends).map(([id, end]) => [id, (newest.get(id) ?? "") > end ? newest.get(id)! : end])) });
        });
        save();
        return count;
      } finally {
        busy = false;
      }
    },
  };
}
export type Follow = ReturnType<typeof makeFollow>;
