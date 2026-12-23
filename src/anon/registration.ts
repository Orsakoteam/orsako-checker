import type { Address, Hex } from "viem";
import { robinhoodChain, type Client } from "../chain.ts";

/**
 * Links a wallet to an anonymous identity commitment. This link is public.
 * What the identity later says is not linked to the wallet.
 */
export type Registration = { wallet: Address; commitment: bigint; signedAt: number; signature: Hex };

export function registrationTypedData(r: Omit<Registration, "signature">) {
  return {
    domain: { name: "Orsako", version: "1", chainId: robinhoodChain.id },
    types: {
      Registration: [
        { name: "wallet", type: "address" },
        { name: "commitment", type: "uint256" },
        { name: "signedAt", type: "uint256" },
      ],
    },
    primaryType: "Registration",
    message: { wallet: r.wallet, commitment: r.commitment, signedAt: BigInt(r.signedAt) },
  } as const;
}

/** Works for normal wallets and smart accounts. */
export const isRegisteredByWallet = (client: Client, r: Registration) =>
  client.verifyTypedData({ ...registrationTypedData(r), address: r.wallet, signature: r.signature });
