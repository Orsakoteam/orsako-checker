import { createHmac, timingSafeEqual } from "node:crypto";
import { holderText } from "./words.ts";

const MINUTE = 60_000, PASS = 24 * 60 * MINUTE;
export class HolderError extends Error {}
export type HolderOptions = {
  /** The least a wallet must hold, in the token's smallest unit, and the same number in words. */
  least: bigint;
  leastText: string;
  key: string;
  verify: (address: string, text: string, signature: string) => Promise<boolean>;
  balance: (address: string) => Promise<bigint>;
  now?: () => number;
};

/** Gives a wallet that holds enough a pass for one day. No list of wallets is kept: the pass itself carries the address, and our signature on it. */
export function makeHolders(o: HolderOptions) {
  const now = o.now ?? Date.now, seen = new Map<string, { at: number; enough: boolean }>();
  const sign = (text: string) => createHmac("sha256", o.key).update(text).digest("base64url");
  /** Asked again every ten minutes, so one bag of tokens cannot open many wallets for a whole day. */
  async function enough(address: string) {
    const old = seen.get(address);
    if (old && now() - old.at < 10 * MINUTE) return old.enough;
    if (seen.size > 5000) seen.clear();
    const yes = (await o.balance(address)) >= o.least;
    seen.set(address, { at: now(), enough: yes });
    return yes;
  }
  const nonce = (address: string, at: number) => createHmac("sha256", o.key).update(`text.${address.toLowerCase()}.${at}`).digest("hex").slice(0, 24);
  const tooFew = () => new HolderError(`This wallet holds less than ${o.leastText} $ORS.`);
  return {
    /** The text to sign. Nothing is kept: the same address and time give the same text again. */
    text(address: string) {
      const at = now();
      return { at, text: holderText(address, at, nonce(address, at)) };
    },
    async enter(asked: { address: string; at: number; signature: string }) {
      const address = asked.address.toLowerCase();
      if (asked.at > now() + 2 * MINUTE || asked.at < now() - 10 * MINUTE) throw new HolderError("That signature is too old. Sign again.");
      if (!(await o.verify(address, holderText(address, asked.at, nonce(address, asked.at)), asked.signature))) throw new HolderError("That signature does not belong to this wallet.");
      seen.delete(address);
      if (!(await enough(address))) throw tooFew();
      const until = now() + PASS, body = `${address}.${until}`;
      return { pass: `${body}.${sign(body)}`, until };
    },
    /** The wallet behind a pass. */
    async check(pass: string): Promise<string> {
      const [address = "", until = "", mark = ""] = pass.split("."), want = Buffer.from(sign(`${address}.${until}`)), got = Buffer.from(mark);
      if (want.length !== got.length || !timingSafeEqual(want, got) || Number(until) < now()) throw new HolderError("Your $ORS access has ended. Show your wallet again.");
      if (!(await enough(address))) throw tooFew();
      return address;
    },
  };
}
export type Holders = ReturnType<typeof makeHolders>;
