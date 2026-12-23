import { createHmac, timingSafeEqual } from "node:crypto";
import { z } from "zod";

// A reason that an agent checks again must keep its first day, or a dead one could be started over
// and look alive. The server signs the reason and its day into an id and stores nothing itself.
const Inside = z.object({ asset: z.string(), measure: z.string(), metric: z.enum(["growthPct", "usd"]), above: z.number(), missesToKill: z.number(), since: z.string() });
export type Ticket = z.infer<typeof Inside>;

const sign = (text: string, secret: string) => createHmac("sha256", secret).update(`orsako reason v1 ${text}`).digest().subarray(0, 16);

export function makeId(t: Ticket, secret: string): string {
  const text = Buffer.from(JSON.stringify([t.asset, t.measure, t.metric, t.above, t.missesToKill, t.since])).toString("base64url");
  return `${text}.${sign(text, secret).toString("base64url")}`;
}

/** Returns nothing for an id that we did not sign, or that was changed. */
export function readId(id: string, secret: string): Ticket | undefined {
  const [text, seal, more] = id.trim().split(".");
  if (!text || !seal || more !== undefined) return undefined;
  const given = Buffer.from(seal, "base64url"), right = sign(text, secret);
  if (given.length !== right.length || !timingSafeEqual(given, right)) return undefined;
  const [asset, measure, metric, above, missesToKill, since] = JSON.parse(Buffer.from(text, "base64url").toString("utf8")) as unknown[];
  return Inside.parse({ asset, measure, metric, above, missesToKill, since });
}
