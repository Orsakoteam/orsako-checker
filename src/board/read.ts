import { keccak256, stringToHex, type Address, type PublicClient } from "viem";
import type { Reason, Status } from "../reasons/types.ts";
import { boardAbi } from "./abi.ts";

export type Reader = Pick<PublicClient, "readContract" | "multicall">;
export type Condition = { metric: Reason["test"]["metric"]; above: number; since: string; failuresToKill: number };

const DAY = 86_400_000;
const STATUS = ["UNKNOWN", "ALIVE", "WEAKENED", "DEAD"] as const satisfies readonly Status[];

export const toDay = (date: string) => Math.floor(Date.parse(date) / DAY);
export const fromDay = (day: number) => new Date(day * DAY).toISOString().slice(0, 10);
/** Percent to parts per million, the unit on chain. */
export const toPpm = (pct: number) => BigInt(Math.round(pct * 10_000));
export const boardId = (key: string) => keccak256(stringToHex(key));

/** Asks the contract, which applies the same rules as `judge`. Needs no key and costs nothing. */
export async function checkOnChain(client: Reader, board: Address, key: string, c: Condition) {
  const usd = c.metric === "usd";
  const [status, endDay, measured] = await client.readContract({
    address: board, abi: boardAbi, functionName: "check",
    args: [boardId(key), usd ? 0 : 1, usd ? BigInt(Math.round(c.above)) : toPpm(c.above), toDay(c.since), c.failuresToKill],
  });
  return {
    status: STATUS[status] ?? "UNKNOWN",
    periodEnd: endDay === 0 ? undefined : fromDay(endDay),
    measured: endDay === 0 ? undefined : usd ? Number(measured) : Number(measured) / 10_000,
  };
}

export async function listSources(client: Reader, board: Address) {
  const base = { address: board, abi: boardAbi } as const;
  const count = Number(await client.readContract({ ...base, functionName: "sourceCount" }));
  return Promise.all(Array.from({ length: count }, async (_, i) => {
    const id = await client.readContract({ ...base, functionName: "sourceIds", args: [BigInt(i)] });
    const [[key, name, , retired], periods] = await Promise.all([
      client.readContract({ ...base, functionName: "sourceInfo", args: [id] }),
      client.readContract({ ...base, functionName: "periodsOf", args: [id] }),
    ]);
    const last = periods.at(-1);
    return { key, name, retired, latestPeriodEnd: last ? fromDay(last.endDay) : undefined, periods };
  }));
}
