import { makeAgentHttp } from "../src/agent/remote.ts";
import { openCatalog } from "../src/catalog/open.ts";

// The public MCP server for AI agents, behind /mcp. It writes nothing. REASON_SECRET signs the ids of reasons:
// without the same secret, ids from before a restart stop working.
const secret = process.env["REASON_SECRET"];
if (!secret || secret.length < 32) throw new Error("REASON_SECRET is missing or too short.");
const catalog = openCatalog();
catalog.size().then((n) => console.log(`${n.stocks} stocks and ${n.crypto} crypto projects`), () => console.error("DefiLlama did not answer. Stocks work, crypto will be tried again."));
makeAgentHttp(catalog, { secret, perHour: Number(process.env["MCP_PER_HOUR"] ?? 1200) }).listen(Number(process.env["PORT"] ?? 8788), () => console.log("agent server ready"));
