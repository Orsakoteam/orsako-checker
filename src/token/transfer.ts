import { erc20Abi, parseEventLogs, type Log } from "viem";

/** What a transaction moved of one token to one address. Of several transfers, the one with the wanted amount counts. */
export function received(logs: readonly Log[], token: string, to: string, amount: bigint): { from: string; value: bigint } | undefined {
  const ours = parseEventLogs({ abi: erc20Abi, eventName: "Transfer", logs: [...logs] })
    .filter((l) => l.address.toLowerCase() === token.toLowerCase() && l.args.to.toLowerCase() === to.toLowerCase());
  const hit = ours.find((l) => l.args.value === amount) ?? ours[0];
  return hit && { from: hit.args.from, value: hit.args.value };
}
