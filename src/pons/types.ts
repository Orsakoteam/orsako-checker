import type { Address, Hex } from "viem";
import type { Client } from "../chain.ts";

export type PonsVersion = "v2" | "v3";

export type Socials = { twitter: string; telegram: string; discord: string; website: string; farcaster: string };

/** What we want to launch. Identical for both versions. The pair is always ETH. */
export type LaunchPlan = {
  name: string;
  symbol: string;
  description: string;
  logo: string;
  socials: Socials;
  creatorFeeRecipient: Address;
  creatorTaxBps: number;
  buybackEnabled: boolean;
  openingBuyWei: bigint;
  salt: Hex;
};

export type Terms = {
  version: PonsVersion;
  factory: Address;
  launchFeeWei: bigint;
  maxCreatorTaxBps: number;
  configEnabled: boolean;
  supply: bigint;
  canLaunch: boolean;
  feeEscrow: Address;
};

/** An unsigned transaction. This project never holds a key and never sends one. */
export type UnsignedLaunch = { version: PonsVersion; from: Address; to: Address; value: bigint; data: Hex };

export type LaunchState = {
  version: PonsVersion;
  token: Address;
  creatorFeeRecipient: Address;
  pairToken: Address;
  creatorTaxBps: number;
  /** v3 tokens are in "pool" from the first block. Only v2 has the other stages. */
  stage: "curve" | "graduating" | "pool" | "rescued";
  curve?: Address;
};

/** The rest of the app talks to this and never asks which Pons version is behind it. */
export interface PonsAdapter {
  version: PonsVersion;
  factory: Address;
  readTerms(client: Client, launcher: Address): Promise<Terms>;
  buildLaunch(client: Client, plan: LaunchPlan, from: Address): Promise<UnsignedLaunch>;
  /** Undefined when this version's factory did not launch the token. */
  readLaunch(client: Client, token: Address): Promise<LaunchState | undefined>;
  /** ETH the recipient can claim now. Fees not swept yet are not included. */
  claimableWei(client: Client, recipient: Address): Promise<bigint>;
}
