import { readFileSync, writeFileSync } from "node:fs";
import { erc20Abi, formatUnits, getAddress, isAddress } from "viem";
import { makeClient } from "../src/chain.ts";
import { readToken } from "../src/token/settings.ts";

// deploy/token.sh runs this. "check" reads the contract on the chain, and "save" writes its address to data/token.json.
// The website, the chat and renting read that file, so the next deploy switches everything on. "save off" undoes it.
const file = new URL("../data/token.json", import.meta.url), [, , what, given = ""] = process.argv;
if (what === "check") {
  await checked(given);
} else if (what !== "save") {
  console.log(`$ORS address: ${readToken().address ?? "none, everything that uses the token is off"}`);
} else {
  const settings = JSON.parse(readFileSync(file, "utf8")) as { address: string | null };
  settings.address = given === "off" ? null : given;
  const text = JSON.stringify(settings, null, 2).replace(/\{\n {4}([^{}]*?)\n {2}\}/g, (_, inner: string) => `{ ${inner.replace(/\n\s+/g, " ")} }`) + "\n";
  readToken(text);
  writeFileSync(file, text);
  console.log(settings.address ? "Saved." : "The token is off.");
}

async function checked(text: string): Promise<void> {
  if (!isAddress(text)) throw new Error("That is not an address, or a letter in it is mistyped.");
  const address = getAddress(text), chain = makeClient(), of = { address, abi: erc20Abi } as const;
  if (!(await chain.getCode({ address }))) throw new Error("There is no contract at that address on Robinhood Chain.");
  const [symbol, name, decimals, supply] = await Promise.all([
    chain.readContract({ ...of, functionName: "symbol" }), chain.readContract({ ...of, functionName: "name" }),
    chain.readContract({ ...of, functionName: "decimals" }), chain.readContract({ ...of, functionName: "totalSupply" }),
  ]);
  console.log(`${name} (${symbol}), ${formatUnits(supply, decimals)} tokens, ${decimals} decimals`);
  if (symbol.replace("$", "").toUpperCase() !== "ORS") throw new Error(`This token is called ${symbol}, not ORS. Nothing was saved.`);
  if (decimals !== 18) throw new Error("Our code expects 18 decimals. Nothing was saved.");
}
