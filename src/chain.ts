import { createPublicClient, defineChain, http } from "viem";

export const robinhoodChain = defineChain({
  id: 4663,
  name: "Robinhood Chain",
  nativeCurrency: { name: "Ether", symbol: "ETH", decimals: 18 },
  rpcUrls: { default: { http: ["https://rpc.mainnet.chain.robinhood.com"] } },
  blockExplorers: { default: { name: "Blockscout", url: "https://robinhoodchain.blockscout.com" } },
});

/** With `patient` it waits longer when the public node asks for fewer questions. */
// A contract may answer "ask this web address instead". We read contracts of strangers, so we never follow that.
export const makeClient = (rpcUrl = process.env["RPC_URL"], patient = false) =>
  createPublicClient({ ccipRead: false, chain: robinhoodChain, transport: http(rpcUrl, patient ? { retryCount: 6, retryDelay: 300 } : {}) });

export type Client = ReturnType<typeof makeClient>;
