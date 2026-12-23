import { getAddress } from "viem";

/** What a holder signs, in the form of "Sign-In with Ethereum" (EIP-4361). Wallets know that form: they check that the site is ours and show it as a sign-in, not as a transaction. */
export const holderText = (address: string, at: number, nonce: string) => `app.orsako.com wants you to sign in with your Ethereum account:
${getAddress(address)}

Show that this wallet holds $ORS. This is free, moves no tokens and gives no permission to spend.

URI: https://app.orsako.com
Version: 1
Chain ID: 4663
Nonce: ${nonce}
Issued At: ${new Date(at).toISOString()}
Expiration Time: ${new Date(at + 10 * 60_000).toISOString()}`;
