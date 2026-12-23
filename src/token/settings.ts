import { readFileSync } from "node:fs";
import { getAddress, isAddress } from "viem";
import { z } from "zod";

/** Everything about $ORS that can change. While `address` is null, nothing that uses the token is on. */
const Settings = z.object({
  address: z.string().refine((a) => isAddress(a), "This address is mistyped.").transform((a) => getAddress(a)).nullable(),
  rent: z.object({
    open: z.boolean(),
    /** What a renter saves by paying in $ORS: 0.05 is five percent. */
    off: z.number().min(0).max(0.5),
    /** Paying in $ORS stays closed until one pool holds this much. A small pool is easy to push. */
    leastPoolUsd: z.number().positive(),
    /** The most one order may cost, so that a wrong price can only do limited harm. */
    mostUsd: z.number().positive(),
  }),
  holder: z.object({
    open: z.boolean(),
    /** Whole tokens a wallet must hold, and the chat messages it then gets in one day. */
    least: z.number().int().positive(),
    messages: z.number().int().positive(),
  }),
  /** Asking for an asset on the public board. The price is in whole $ORS. */
  board: z.object({ open: z.boolean(), price: z.number().int().positive() }),
});
export type TokenSettings = z.infer<typeof Settings>;

export const readToken = (text = readFileSync(new URL("../../data/token.json", import.meta.url), "utf8")): TokenSettings => Settings.parse(JSON.parse(text));
