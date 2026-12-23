import { readFileSync } from "node:fs";
import { bytesToHex, formatEther, isAddress, parseEther, type Address } from "viem";
import { makeClient } from "./chain.ts";
import { adapters, simulateLaunch } from "./pons/index.ts";
import type { LaunchPlan, PonsVersion, Socials } from "./pons/types.ts";
import { fetchAllPeriods, sourceId } from "./reasons/fetch.ts";
import { judge } from "./reasons/judge.ts";
import type { Reason } from "./reasons/types.ts";

const load = <T>(path: string): T => JSON.parse(readFileSync(new URL(path, import.meta.url), "utf8")) as T;

type LaunchConfig = {
  ponsVersion: PonsVersion | null;
  name: string;
  symbol: string | null;
  description: string;
  logo: string;
  socials: Socials;
  creatorFeeRecipient: Address | null;
  creatorTaxBps: number;
  buybackEnabled: boolean;
  openingBuyEth: string;
};

function planFrom(c: LaunchConfig, recipient: Address, symbol: string): LaunchPlan {
  return {
    name: c.name,
    symbol,
    description: c.description,
    logo: c.logo,
    socials: c.socials,
    creatorFeeRecipient: recipient,
    creatorTaxBps: c.creatorTaxBps,
    buybackEnabled: c.buybackEnabled,
    openingBuyWei: parseEther(c.openingBuyEth),
    salt: bytesToHex(crypto.getRandomValues(new Uint8Array(32))),
  };
}

async function status() {
  const today = new Date().toISOString().slice(0, 10);
  const reasons = load<Reason[]>("../data/reasons.json");
  const periods = await fetchAllPeriods(reasons.map((r) => r.evidence));
  for (const r of reasons) {
    const v = judge(r, periods.get(sourceId(r.evidence)) ?? [], today);
    console.log(`${v.status.padEnd(8)} ${r.statement}\n         ${v.why}${v.period ? `\n         ${v.period.proofUrl}` : ""}`);
  }
}

/** Compares both versions with the current settings. Placeholders stand in for undecided values. */
async function ponsCheck() {
  const client = makeClient();
  const c = load<LaunchConfig>("../launch.config.json");
  const wallet = c.creatorFeeRecipient ?? "0x000000000000000000000000000000000000bEEF";
  const plan = planFrom(c, wallet, c.symbol ?? "TEST");
  for (const a of Object.values(adapters)) {
    const t = await a.readTerms(client, wallet);
    const tx = await a.buildLaunch(client, plan, wallet);
    const result = await simulateLaunch(client, tx).then(
      () => "passes",
      (e: Error) => `FAILS: ${e.message.split("\n")[0]}`,
    );
    console.log(
      `Pons ${a.version}: launches ${t.canLaunch && t.configEnabled ? "open" : "closed"}, fee ${formatEther(t.launchFeeWei)} ETH, ` +
        `supply ${formatEther(t.supply)}, max creator tax ${t.maxCreatorTaxBps / 100}%, simulation ${result}`,
    );
  }
}

/** Prints the unsigned launch transaction for the chosen version. Signing happens in your own wallet. */
async function ponsPrepare() {
  const c = load<LaunchConfig>("../launch.config.json");
  if (!c.ponsVersion || !c.symbol || !c.creatorFeeRecipient) {
    const missing = (["ponsVersion", "symbol", "creatorFeeRecipient"] as const).filter((k) => !c[k]);
    throw new Error(`Decide these in launch.config.json first: ${missing.join(", ")}`);
  }
  if (!Object.hasOwn(adapters, c.ponsVersion)) throw new Error('ponsVersion must be "v2" or "v3"');
  if (!isAddress(c.creatorFeeRecipient)) throw new Error("creatorFeeRecipient is not a valid address");

  const client = makeClient();
  const tx = await adapters[c.ponsVersion].buildLaunch(client, planFrom(c, c.creatorFeeRecipient, c.symbol), c.creatorFeeRecipient);
  await simulateLaunch(client, tx);
  console.log(JSON.stringify({ ...tx, value: tx.value.toString(), chainId: client.chain.id }, null, 2));
  console.error(`Simulation passed. Total cost ${formatEther(tx.value)} ETH plus gas. Nothing was sent.`);
}

const commands: Record<string, () => Promise<void>> = { status, "pons-check": ponsCheck, "pons-prepare": ponsPrepare };
const run = commands[process.argv[2] ?? ""];
if (!run) {
  console.error(`Commands: ${Object.keys(commands).join(", ")}`);
  process.exitCode = 1;
} else {
  await run().catch((e: Error) => {
    console.error(e.message);
    process.exitCode = 1;
  });
}
