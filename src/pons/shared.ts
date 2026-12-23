import { isAddress, parseAbi, zeroAddress, type Address, type Hex } from "viem";
import type { Client } from "../chain.ts";
import type { LaunchPlan, LaunchState, PonsVersion } from "./types.ts";

export const LAUNCH_CONFIG_ID = 0n;
export const PAIR_ETH = zeroAddress;

export const STRUCTS = [
  "struct Socials { string twitter; string telegram; string discord; string website; string farcaster; }",
  "struct TokenParams { string name; string symbol; string logo; string description; Socials socials; address creatorFeeRecipient; uint16 creatorTaxBps; bool buybackEnabled; bytes32 expectedEconomics; bytes32 salt; }",
] as const;

/** Calls with the same signature and meaning on both factories. */
export const commonAbi = parseAbi([
  "struct LaunchedToken { address token; address curve; address deployer; address creatorFeeRecipient; address pairToken; uint256 graduationThreshold; uint24 poolFee; int24 tickSpacing; uint16 creatorTaxBps; bool buybackEnabled; uint8 phase; uint256 sweptQuote; uint256 sweptTokens; uint256 sweptAt; bool exists; }",
  "function getLaunchedToken(address token) view returns (LaunchedToken)",
  "function previewLaunchEconomics(uint256 launchConfigId, address pairToken) view returns (bytes32)",
  "function launchFee() view returns (uint256)",
  "function canLaunch(address launcher) view returns (bool)",
  "function maxCreatorTaxBps() view returns (uint256)",
  "function feeEscrow() view returns (address)",
]);

const escrowAbi = parseAbi(["function balanceOf(address recipient) view returns (uint256)"]);

const LIMITS = { name: 64, symbol: 16, logo: 512, description: 2048 } as const;
const SOCIAL_LIMIT = 256;

/** Returns every problem at once, because launch settings cannot be changed after signing. */
export function planProblems(plan: LaunchPlan, maxCreatorTaxBps = 1000): string[] {
  const bytes = (s: string) => new TextEncoder().encode(s).length;
  const out: string[] = [];
  if (!plan.name.trim()) out.push("name is empty");
  if (!plan.symbol.trim()) out.push("symbol is empty");
  for (const [k, max] of Object.entries(LIMITS) as [keyof typeof LIMITS, number][])
    if (bytes(plan[k]) > max) out.push(`${k} is longer than ${max} bytes`);
  for (const [k, v] of Object.entries(plan.socials))
    if (bytes(v) > SOCIAL_LIMIT) out.push(`socials.${k} is longer than ${SOCIAL_LIMIT} bytes`);
  if (!isAddress(plan.creatorFeeRecipient) || plan.creatorFeeRecipient === zeroAddress)
    out.push("creatorFeeRecipient must be a real wallet");
  if (!Number.isInteger(plan.creatorTaxBps) || plan.creatorTaxBps < 0 || plan.creatorTaxBps > maxCreatorTaxBps)
    out.push(`creatorTaxBps must be between 0 and ${maxCreatorTaxBps}`);
  if (plan.openingBuyWei < 0n) out.push("openingBuyWei is negative");
  return out;
}

/** Reads fee and pinned terms right before building, so a changed config reverts instead of surprising us. */
export async function readQuote(client: Client, factory: Address, plan: LaunchPlan) {
  const read = { address: factory, abi: commonAbi } as const;
  const [expectedEconomics, launchFeeWei, maxTax] = await Promise.all([
    client.readContract({ ...read, functionName: "previewLaunchEconomics", args: [LAUNCH_CONFIG_ID, PAIR_ETH] }),
    client.readContract({ ...read, functionName: "launchFee" }),
    client.readContract({ ...read, functionName: "maxCreatorTaxBps" }),
  ]);
  const problems = planProblems(plan, Number(maxTax));
  if (problems.length) throw new Error(`Launch plan is not ready: ${problems.join("; ")}`);
  const { openingBuyWei: _, ...rest } = plan;
  return { params: { ...rest, expectedEconomics: expectedEconomics }, launchFeeWei };
}

export async function readCommonTerms(client: Client, factory: Address, launcher: Address) {
  const read = { address: factory, abi: commonAbi } as const;
  const [launchFeeWei, maxTax, canLaunch, feeEscrow] = await Promise.all([
    client.readContract({ ...read, functionName: "launchFee" }),
    client.readContract({ ...read, functionName: "maxCreatorTaxBps" }),
    client.readContract({ ...read, functionName: "canLaunch", args: [launcher] }),
    client.readContract({ ...read, functionName: "feeEscrow" }),
  ]);
  return { factory, launchFeeWei, maxCreatorTaxBps: Number(maxTax), canLaunch, feeEscrow };
}

const STAGES = ["curve", "graduating", "pool", "rescued"] as const;

export async function readLaunchRecord(
  client: Client,
  version: PonsVersion,
  factory: Address,
  token: Address,
): Promise<LaunchState | undefined> {
  const r = await client.readContract({ address: factory, abi: commonAbi, functionName: "getLaunchedToken", args: [token] });
  if (!r.exists) return undefined;
  const stage = STAGES[r.phase];
  if (!stage) throw new Error(`Unknown Pons phase ${r.phase}`);
  return {
    version,
    token: r.token,
    creatorFeeRecipient: r.creatorFeeRecipient,
    pairToken: r.pairToken,
    creatorTaxBps: r.creatorTaxBps,
    stage,
    ...(r.curve !== zeroAddress && { curve: r.curve }),
  };
}

/** Each version has its own escrow. Asking the wrong one returns zero instead of failing. */
export async function readClaimable(client: Client, factory: Address, recipient: Address): Promise<bigint> {
  const escrow = await client.readContract({ address: factory, abi: commonAbi, functionName: "feeEscrow" });
  return client.readContract({ address: escrow, abi: escrowAbi, functionName: "balanceOf", args: [recipient] });
}
