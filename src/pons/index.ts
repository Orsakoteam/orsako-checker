import type { Address } from "viem";
import type { Client } from "../chain.ts";
import { ponsV2 } from "./v2.ts";
import { ponsV3 } from "./v3.ts";
import type { LaunchState, PonsAdapter, PonsVersion, UnsignedLaunch } from "./types.ts";

export const adapters: Record<PonsVersion, PonsAdapter> = { v2: ponsV2, v3: ponsV3 };

/** Finds a token on whichever version launched it. */
export async function findLaunch(client: Client, token: Address): Promise<LaunchState | undefined> {
  const found = await Promise.all(Object.values(adapters).map((a) => a.readLaunch(client, token)));
  return found.find((l) => l !== undefined);
}

/**
 * Runs the launch on the live chain state without sending it. The sender gets a pretend
 * balance, so this works from an empty wallet. Throws when the real launch would revert.
 */
export async function simulateLaunch(client: Client, tx: UnsignedLaunch): Promise<void> {
  await client.call({
    account: tx.from,
    to: tx.to,
    data: tx.data,
    value: tx.value,
    stateOverride: [{ address: tx.from, balance: tx.value + 10n ** 18n }],
  });
}
