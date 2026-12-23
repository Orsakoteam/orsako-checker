import { readFileSync } from "node:fs";
import { z } from "zod";

/** Which number a token on Robinhood Chain belongs to. `asset` is null when it has no revenue that we can read. */
const Token = z.object({
  address: z.string().regex(/^0x[0-9a-f]{40}$/),
  kind: z.enum(["stock", "fund", "coin", "dollar"]),
  asset: z.string().regex(/^(stock|crypto):.+$/).nullable(),
  symbol: z.string().min(1),
  name: z.string().min(1),
  decimals: z.number().int().min(0).max(36),
});
const File = z.object({ readOn: z.iso.date(), tokens: z.array(Token) });
export type Token = z.infer<typeof Token>;
export type TokenFile = z.infer<typeof File>;

export const readTokens = (): TokenFile => File.parse(JSON.parse(readFileSync(new URL("../../data/tokens.json", import.meta.url), "utf8")));
