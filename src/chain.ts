import { createPublicClient, defineChain, http } from "viem";

export const robinhoodChain = defineChain({
  id: 4663,
  name: "Robinhood Chain",
  nativeCurrency: { name: "Ether", symbol: "ETH", decimals: 18 },
  rpcUrls: { default: { http: ["https://rpc.mainnet.chain.robinhood.com"] } },
  blockExplorers: { default: { name: "Blockscout", url: "https://robinhoodchain.blockscout.com" } },
});

export const makeClient = (rpcUrl = process.env["RPC_URL"]) =>
  createPublicClient({ chain: robinhoodChain, transport: http(rpcUrl) });

export type Client = ReturnType<typeof makeClient>;
