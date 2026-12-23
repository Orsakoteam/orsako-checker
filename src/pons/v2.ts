import { encodeFunctionData, parseAbi } from "viem";
import { LAUNCH_CONFIG_ID, PAIR_ETH, readClaimable, readCommonTerms, readLaunchRecord, readQuote, STRUCTS } from "./shared.ts";
import type { PonsAdapter } from "./types.ts";

const FACTORY = "0x7eD598BcEf8bd9Edd8C97A195C6d13f40801EC7e";
const LAUNCH_AND_BUY = "0xe33E9E479dF8802cb0866d5d05258bEc4cF62948";

export const v2Abi = parseAbi([
  ...STRUCTS,
  "struct LaunchConfig { uint256 supply; uint256 curveFeeBps; uint256 phantomQuote; uint256 graduationThreshold; uint24 poolFee; int24 tickSpacing; bool enabled; }",
  "function getLaunchConfig(uint256 id) view returns (LaunchConfig)",
  "function launchToken(TokenParams params, uint256 launchConfigId, address pairToken) payable returns (address token, address curve)",
  "function launchAndBuy(TokenParams params, uint256 launchConfigId, address pairToken, uint256 quoteIn, uint256 minTokensOut, address recipient, address[] snipeTaxExemptions) payable returns (address token, address curve, uint256 tokensOut)",
]);

/** Pons v2: bonding curve first, then a locked Uniswap v4 pool. */
export const ponsV2: PonsAdapter = {
  version: "v2",
  factory: FACTORY,

  async readTerms(client, launcher) {
    const [common, config] = await Promise.all([
      readCommonTerms(client, FACTORY, launcher),
      client.readContract({ address: FACTORY, abi: v2Abi, functionName: "getLaunchConfig", args: [LAUNCH_CONFIG_ID] }),
    ]);
    return { version: "v2", ...common, configEnabled: config.enabled, supply: config.supply };
  },

  async buildLaunch(client, plan, from) {
    const { params, launchFeeWei } = await readQuote(client, FACTORY, plan);
    if (plan.openingBuyWei === 0n) {
      const data = encodeFunctionData({ abi: v2Abi, functionName: "launchToken", args: [params, LAUNCH_CONFIG_ID, PAIR_ETH] });
      return { version: "v2", from, to: FACTORY, value: launchFeeWei, data };
    }
    // The buy runs inside the launch transaction at pinned terms, so nobody can trade ahead of it
    // and a minimum output of zero is safe. The exemption list stays empty: no wallet gets special access.
    const data = encodeFunctionData({
      abi: v2Abi,
      functionName: "launchAndBuy",
      args: [params, LAUNCH_CONFIG_ID, PAIR_ETH, plan.openingBuyWei, 0n, from, []],
    });
    return { version: "v2", from, to: LAUNCH_AND_BUY, value: launchFeeWei + plan.openingBuyWei, data };
  },

  readLaunch: (client, token) => readLaunchRecord(client, "v2", FACTORY, token),
  claimableWei: (client, recipient) => readClaimable(client, FACTORY, recipient),
};
