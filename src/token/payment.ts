import { getAddress, type PublicClient } from "viem";
import { received } from "./transfer.ts";

/** Where visitors pay. */
export const payTo = () => getAddress(process.env["RENT_PAY_TO"] ?? "0x04e2c7f699661fBD679A89E6442d286785a180Fe");

/** `to` is null when the payment did not reach us. `at` is the time of its block. */
export type Payment = { to: string | null; from: string; value: bigint; ok: boolean; at: number };

/** Reads a payment from the chain, or gives undefined while it is not there yet. With `wanted` it looks for that token and not for ETH. */
export const paymentsTo = (chain: Pick<PublicClient, "getTransaction" | "getTransactionReceipt" | "getBlock" | "getBlockNumber">, payTo: string) =>
  async (tx: string, wanted?: { address: string; amount: bigint }): Promise<Payment | undefined> => {
    const hash = tx as `0x${string}`;
    const [sent, receipt] = await Promise.all([chain.getTransaction({ hash }), chain.getTransactionReceipt({ hash })]).catch((e: Error) => {
      if (/NotFound/.test(e.name)) return [];
      throw e;
    });
    if (!sent || !receipt) return undefined;
    const [block, newest] = await Promise.all([chain.getBlock({ blockNumber: receipt.blockNumber }), chain.getBlockNumber({ cacheTime: 0 })]);
    // A few blocks later the payment is settled.
    if (newest - receipt.blockNumber < 3n) return undefined;
    const ok = receipt.status === "success", at = Number(block.timestamp) * 1000;
    if (!wanted) return { to: sent.to, from: sent.from, value: sent.value, ok, at };
    const got = received(receipt.logs, wanted.address, payTo, wanted.amount);
    return { to: got ? payTo : null, from: got?.from ?? sent.from, value: got?.value ?? 0n, ok, at };
  };
