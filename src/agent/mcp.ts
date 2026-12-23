import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { readFileSync } from "node:fs";
import { isAddress } from "viem";
import { z } from "zod";
import { checkOnChain, listSources } from "../board/read.ts";
import { makeClient } from "../chain.ts";

// Lets an AI agent ask whether a reason is still true. Read only: it has no key and cannot trade.
const file = JSON.parse(readFileSync(new URL("../../board.config.json", import.meta.url), "utf8")) as { address: string | null };
const board = process.env["BOARD_ADDRESS"] ?? file.address;
if (!board || !isAddress(board)) {
  console.error("No board yet. Deploy it first, or set BOARD_ADDRESS.");
  process.exit(1);
}
const client = makeClient();
const answer = (data: object) => ({ content: [{ type: "text" as const, text: JSON.stringify(data) }] });
const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine((d) => !Number.isNaN(Date.parse(d)), "not a real date");

const server = new McpServer({ name: "reason-board", version: "0.1.0" });

server.registerTool(
  "list_sources",
  { description: "Lists the companies and crypto projects whose numbers are on the board, with the key that check_reason needs.", annotations: { readOnlyHint: true } },
  async () => answer((await listSources(client, board)).map(({ key, name, retired, latestPeriodEnd }) => ({ key, name, retired, latestPeriodEnd }))),
);

server.registerTool(
  "check_reason",
  {
    description:
      "Checks on chain whether a reason for holding an asset is still true. ALIVE: the latest number meets the condition. WEAKENED: it missed. " +
      "DEAD: it missed several periods in a row. UNKNOWN: data is missing or too old; do not treat it as ALIVE. This is data, not investment advice.",
    inputSchema: {
      key: z.string().describe("Source key from list_sources"),
      metric: z.enum(["usd", "growthPct"]).describe("usd: dollars per period. growthPct: growth in percent, stocks against a year earlier, crypto against the previous three months"),
      above: z.number().describe("The number must be greater than this. For growthPct, -20 means it may not fall by more than 20%"),
      since: date.describe("Day the reason was written, YYYY-MM-DD. Keep it the same on every check, or a dead reason can look alive again"),
      missesToKill: z.number().int().min(1).max(10).default(2),
    },
    annotations: { readOnlyHint: true },
  },
  async ({ key, metric, above, since, missesToKill }) =>
    answer(await checkOnChain(client, board, key, { metric, above, since, failuresToKill: missesToKill })),
);

await server.connect(new StdioServerTransport());
