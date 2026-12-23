import { parseAbi, type Address, type Hex } from "viem";
import { robinhoodChain, type Client } from "../chain.ts";

/** A wallet's signed statement that a holding rests on a reason. Signing is free and moves no funds. */
export type Attachment = { wallet: Address; reasonId: string; stockToken: Address; signedAt: number; signature: Hex };

export function typedData(a: Omit<Attachment, "signature">) {
  return {
    domain: { name: "Orsako", version: "1", chainId: robinhoodChain.id },
    types: {
      Attachment: [
        { name: "wallet", type: "address" },
        { name: "reasonId", type: "string" },
        { name: "stockToken", type: "address" },
        { name: "signedAt", type: "uint256" },
      ],
    },
    primaryType: "Attachment",
    message: { wallet: a.wallet, reasonId: a.reasonId, stockToken: a.stockToken, signedAt: BigInt(a.signedAt) },
  } as const;
}

/** Works for normal wallets and smart accounts. */
export const isSignedByWallet = (client: Client, a: Attachment) =>
  client.verifyTypedData({ ...typedData(a), address: a.wallet, signature: a.signature });

const stockAbi = parseAbi([
  "function balanceOf(address) view returns (uint256)",
  "function uiMultiplier() view returns (uint256)",
]);

/**
 * Real share count behind a Stock Token balance. The multiplier carries splits and
 * reinvested dividends. Chainlink's Stock Token price already includes it, so multiply
 * that price by `tokens`, never by `shares`.
 */
export async function readHolding(client: Client, stockToken: Address, wallet: Address) {
  const read = { address: stockToken, abi: stockAbi } as const;
  const [raw, multiplier] = await Promise.all([
    client.readContract({ ...read, functionName: "balanceOf", args: [wallet] }),
    client.readContract({ ...read, functionName: "uiMultiplier" }),
  ]);
  return { tokens: Number(raw) / 1e18, shares: Number((raw * multiplier) / 10n ** 18n) / 1e18 };
}
