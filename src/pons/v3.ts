import { encodeFunctionData, parseAbi } from "viem";
import { LAUNCH_CONFIG_ID, PAIR_ETH, readClaimable, readCommonTerms, readLaunchRecord, readQuote, STRUCTS } from "./shared.ts";
import type { PonsAdapter } from "./types.ts";

/** A proxy, so the address survives Pons upgrades. */
const FACTORY = "0x134216dE473810945cD63d6c874e7a5c42E64ced";

export const v3Abi = parseAbi([
  ...STRUCTS,
  "struct LaunchConfig { uint256 supply; uint24 poolFee; int24 tickSpacing; int24 openingTick; bool enabled; }",
  "function getLaunchConfig(uint256 id) view returns (LaunchConfig)",
  "function launchTokenInstant(TokenParams params, uint256 launchConfigId, address pairToken, uint256 devBuyQuote, uint256 minDevBuyOut) payable returns (address token, uint256 positionId)",
]);

/** Pons v3: no curve. The whole supply goes into a locked Uniswap v4 pool in the launch transaction. */
export const ponsV3: PonsAdapter = {
  version: "v3",
  factory: FACTORY,

  async readTerms(client, launcher) {
    const [common, config] = await Promise.all([
      readCommonTerms(client, FACTORY, launcher),
      client.readContract({ address: FACTORY, abi: v3Abi, functionName: "getLaunchConfig", args: [LAUNCH_CONFIG_ID] }),
    ]);
    return { version: "v3", ...common, configEnabled: config.enabled, supply: config.supply };
  },

  async buildLaunch(client, plan, from) {
    const { params, launchFeeWei } = await readQuote(client, FACTORY, plan);
    // The opening buy runs inside the launch transaction at pinned terms, so a minimum of zero is safe.
    const data = encodeFunctionData({
      abi: v3Abi,
      functionName: "launchTokenInstant",
      args: [params, LAUNCH_CONFIG_ID, PAIR_ETH, plan.openingBuyWei, 0n],
    });
    return { version: "v3", from, to: FACTORY, value: launchFeeWei + plan.openingBuyWei, data };
  },

  readLaunch: (client, token) => readLaunchRecord(client, "v3", FACTORY, token),
  claimableWei: (client, recipient) => readClaimable(client, FACTORY, recipient),
};
