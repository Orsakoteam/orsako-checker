import { createHash } from "node:crypto";
import { copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { stripTypeScriptTypes } from "node:module";
import { Script } from "node:vm";
import { politeGet } from "../src/catalog/get.ts";
import { openCatalog } from "../src/catalog/open.ts";
import { fetchAllPeriods, sourceId } from "../src/reasons/fetch.ts";
import { judge } from "../src/reasons/judge.ts";
import type { Diary } from "../src/agent/watch.ts";
import { HOLDER_MODELS, MODELS, PRIVATE } from "../src/chat/models.ts";
import { readToken } from "../src/token/settings.ts";
import type { Reason } from "../src/reasons/types.ts";
import { markSvg, tokenSvg } from "./logo.ts";
import { readMarket } from "./market.ts";
import { readReplay } from "./replay.ts";

// Collects the public numbers once and writes a static site. The site has no server side.
const root = new URL("../", import.meta.url);
const dist = new URL("dist/", root);
const PAGES = ["check", "ask-ai", "agents", "gpu", "public-reasons", "build", "privacy", "how-it-works", "roadmap", "token", "docs"];
const read = (path: string) => readFileSync(new URL(path, root), "utf8");
const SCRIPTS = ["app", "site", "find", "gpu", "rent", "notify", "scenes", "scroll", "view", "motion", "rope", "table", "handover", "arrive", "wallet", "transfer", "holder", "replay", "board", "holdings", "scan"];
const FONT = "node_modules/@fontsource-variable/mona-sans/files/mona-sans-latin-wdth-normal.woff2";

// Scripts, styles and the font carry this mark in their address, so a browser may keep them for good. New code gets a new mark.
const sum = createHash("sha256");
for (const f of [...SCRIPTS.map((name) => `web/${name}.ts`), "src/reasons/judge.ts", "src/reasons/context.ts", "src/reasons/replay.ts", "src/gpu/limit.ts", "src/wallet/watch.ts", "web/style.css", FONT]) sum.update(readFileSync(new URL(f, root)));
const version = sum.digest("hex").slice(0, 10);

/** Every script that this one needs, however deep, so that the browser asks for all of them at once. */
function needs(name: string, found = new Set<string>()) {
  for (const [, next] of readFileSync(new URL(`${name}.js`, dist), "utf8").matchAll(/from "\.\/(\w+)\.js/g)) if (!found.has(next!)) needs(next!, found.add(next!));
  return found;
}
function marked(name: string, text: string) {
  if (name === "sw.js") return text;
  if (name.endsWith(".js")) return text.replace(/"\.\/(\w+)\.js"/g, `"./$1.js?v=${version}"`);
  if (name === "style.css") return text.replace("/font.woff2", `/font.woff2?v=${version}`);
  if (!name.endsWith(".html")) return text;
  return text
    .replace(/<script type="module" src="\/(\w+)\.js"><\/script>/, (tag, entry: string) => [...needs(entry)].map((n) => `<link rel="modulepreload" href="/${n}.js">\n`).join("") + tag)
    .replace(/(href|src)="\/(\w+\.js|style\.css|font\.woff2)"/g, `$1="/$2?v=${version}"`);
}
const write = (name: string, text: string) => writeFileSync(new URL(name, dist), marked(name, text));

const token = readToken();
const reasons = JSON.parse(read("data/reasons.json")) as Reason[];
const periods = await fetchAllPeriods(reasons.map((r) => r.evidence));

const sources = [...new Map(reasons.map((r) => [sourceId(r.evidence), r.evidence]))].map(([id, evidence]) => ({
  id, evidence, periods: (periods.get(id) ?? []).slice(-16),
}));
const empty = sources.filter((s) => s.periods.length === 0);
if (empty.length) throw new Error(`No data for ${empty.map((s) => s.id).join(", ")}`);
// Still on the board, but not shown: visitors could take this site for a project of the Hyperliquid network.
const hidden = new Set(["HYPE"]);
const catalog = openCatalog(), assets = await catalog.all();
// The app works without this table, so a bad day at one of the sources does not stop the build.
const market = await readMarket(catalog, hidden).catch((e: unknown) => {
  console.error("No market table:", e);
  return { rows: [], sources: [] };
});

// Without new history the file of yesterday stays, and that is good enough for a look at the past.
const past = await readReplay(politeGet(120, 2), await catalog.projects(), hidden).catch((e: unknown) => void console.error("No history for the replay:", e));

// Crypto, stocks and GPUs take turns, crypto first, so that every list and scene starts with each.
const listed = reasons.filter((r) => !hidden.has(r.asset)), coins = listed.filter((r) => r.evidence.source === "llama"), cards = listed.filter((r) => r.evidence.source === "akash"), shares = listed.filter((r) => r.evidence.source !== "llama" && r.evidence.source !== "akash");
const watched = Array.from({ length: Math.max(coins.length, shares.length, cards.length) }, (_, i) => [coins[i], shares[i], cards[i]]).flat().filter((r) => r !== undefined);
const shown = new Set(watched.map((r) => sourceId(r.evidence)));

const notes = existsSync(new URL("state/notes.json", root)) ? (JSON.parse(read("state/notes.json")) as Diary).notes.filter((n) => !hidden.has(n.asset)).slice(-10).reverse() : [];

for (const folder of ["examples", "app", "handover", "wallets", ...PAGES]) mkdirSync(new URL(`${folder}/`, dist), { recursive: true });
write("data.json", JSON.stringify({ builtOn: new Date().toISOString().slice(0, 10), sources: sources.filter((s) => shown.has(s.id)), watched, notes, models: MODELS.map(({ id, name, maker }) => ({ id, name, maker })),
  ...(token.address && token.holder.open ? { token: { address: token.address, least: token.holder.least, messages: token.holder.messages, models: HOLDER_MODELS.map(({ id, name, maker }) => ({ id, name, maker })) } } : {}) }));
write("market.json", JSON.stringify(market));
if (past) write("replay.json", JSON.stringify(past));
write("judge.js", stripTypeScriptTypes(read("src/reasons/judge.ts")));
write("context.js", stripTypeScriptTypes(read("src/reasons/context.ts")).replace("./judge.ts", "./judge.js"));
// Not every browser lets a service worker import, so its parts are put into one file.
const worker = ["src/reasons/judge.ts", "src/notify/news.ts", "web/sw.ts"].map((f) => stripTypeScriptTypes(read(f)).replace(/^import .*$/gm, "").replace(/^export /gm, "")).join("\n");
// Only reads it, so that a mistake stops the build and not the visitor's browser.
new Script(worker);
write("sw.js", worker);
write("manifest.json", JSON.stringify({ name: "Orsako", short_name: "Orsako", description: "Check before your agent buys.", start_url: "/app", scope: "/", display: "standalone", background_color: "#ffffff", theme_color: "#17123f", icons: [192, 512].map((n) => ({ src: `/icon-${n}.png`, sizes: `${n}x${n}`, type: "image/png" })) }));
write("app/manifest.json", JSON.stringify({ name: "Orsako", short_name: "Orsako", description: "Check before your agent buys.", id: "/", start_url: "/", scope: "/", display: "standalone", background_color: "#ffffff", theme_color: "#17123f", icons: [192, 512].map((n) => ({ src: `/icon-${n}.png`, sizes: `${n}x${n}`, type: "image/png" })) }));
write("past.js", stripTypeScriptTypes(read("src/reasons/replay.ts")).replace("./judge.ts", "./judge.js"));
write("watch.js", stripTypeScriptTypes(read("src/wallet/watch.ts")));
write("limit.js", stripTypeScriptTypes(read("src/gpu/limit.ts")));
write("assets.json", JSON.stringify(assets.map((a) => [a.id, a.ticker ?? "", a.name, a.onRobinhood ? 1 : 0])));
for (const name of SCRIPTS) write(`${name}.js`, stripTypeScriptTypes(read(`web/${name}.ts`)).replace("../src/reasons/judge.ts", "./judge.js").replace("../src/reasons/context.ts", "./context.js").replace("../src/gpu/limit.ts", "./limit.js").replace("../src/reasons/replay.ts", "./past.js").replace("../src/wallet/watch.ts", "./watch.js").replaceAll(/from "\.\/(\w+)\.ts"/g, 'from "./$1.js"'));
for (const name of ["metamask", "rabby", "okx", "coinbase", "trust", "rainbow", "zerion"]) write(`wallets/${name}.svg`, read(`web/wallets/${name}.svg`));
for (const name of ["instructions.txt", "reasons.json", "check.mjs", "check.py"]) write(`examples/${name}`, read(`examples/${name}`));
write("examples/GuardedAction.sol", read("contracts/examples/GuardedAction.sol"));
write("style.css", read("web/style.css"));
const mark = markSvg("currentColor", ' aria-hidden="true"');
write("favicon.svg", tokenSvg(230));
for (const name of ["favicon.ico", "apple-touch-icon.png", "logo.png", "preview.png", "icon-192.png", "icon-512.png", "badge.png"]) copyFileSync(new URL(`web/icons/${name}`, root), new URL(name, dist));
write("handover/index.html", read("web/handover.html"));
write("app/index.html", read("web/app.html").replace("{{mark}}", mark));

const count = (n: number) => n.toLocaleString("en"), items = (list: readonly string[]) => list.map((t) => `<li>${t}</li>`).join("");
const sentence = (list: readonly string[]) => `${list.slice(0, -1).join(", ")} and ${list.at(-1)}`;
const apps = ["Grok", "ChatGPT", "Claude", "Claude Code", "Codex CLI"];
const safe = (text: string) => text.replaceAll("&", "&amp;").replaceAll("<", "&lt;");
/** The example that the pages explain, with today's number and answer. */
const aave = reasons.find((r) => r.id === "aave-revenue-5m")!, aaveNow = judge(aave, periods.get(sourceId(aave.evidence)) ?? [], new Date().toISOString().slice(0, 10));
const fills: Record<string, string> = {
  aavesay: safe(aave.statement), aavestatus: aaveNow.status, aaveword: aaveNow.status[0] + aaveNow.status.slice(1).toLowerCase(), aavewordlow: aaveNow.status.toLowerCase(), aavewhy: safe(aaveNow.why),
  instructions: safe(read("examples/instructions.txt").trim()), reasonsfile: safe(read("examples/reasons.json").trim()),
  tokenstate: token.address ? "Works now" : "Ready, starts after the launch",
  tokendocs: token.address ? `$ORS is on Robinhood Chain. Its only address is <code>${token.address}</code>.` : "$ORS is the Orsako token. It has not launched yet and has no contract address. Any token that uses our name now is not ours.",
  stocks: count(assets.filter((a) => a.id.startsWith("stock:")).length),
  crypto: count(assets.filter((a) => a.id.startsWith("crypto:")).length),
  gpurented: count(Math.round(sources.find((s) => s.id === "akash:all:gpus")!.periods.at(-1)!.usd)),
  robinhood: count(assets.filter((a) => a.onRobinhood).length),
  ainames: items([...MODELS, PRIVATE].map((m) => m.name)), makernames: items([...MODELS.map((m) => m.maker), "Qwen"]), appnames: items(apps),
  ailist: sentence(MODELS.map((m) => m.name)), applist: sentence(apps),
  aitable: [...MODELS, PRIVATE].map((m) => `<li><b>${m.name}</b> <span>${m.maker}</span></li>`).join(""),
  gate: read("web/pages/gate.part.html"),
  tokenleast: count(token.holder.least), tokenmessages: count(token.holder.messages), tokenoff: String(Math.round(token.rent.off * 100)), holderais: sentence(HOLDER_MODELS.map((m) => m.name)),
  tokenhead: token.address
    ? `<h1 id="title">$ORS is the Orsako token</h1><p class="big">It is on Robinhood Chain, chain ID 4663. This is its only address. A token with any other address is not ours.</p><p class="address"><a href="https://robinhoodchain.blockscout.com/token/${token.address}" target="_blank" rel="noopener noreferrer"><code>${token.address}</code></a></p>`
    : `<h1 id="title">$ORS is the Orsako token. It has not launched yet.</h1><p class="big">It will launch on Robinhood Chain. There is no contract address today, so any token that uses our name now is not ours. The address will appear on this page and on <a href="https://x.com/orsakoRH" target="_blank" rel="noopener noreferrer">@orsakoRH</a>.</p>`,
  tokencopy: token.address ? `<div class="copy ca"><a href="/token">$ORS contract</a><code>${token.address}</code></div>` : "",
  tokenwhen: token.address ? "" : "None of this works before the launch.",
  tokenroad: token.address ? "" : `<li>Launch <a href="/token">$ORS</a> on Robinhood Chain. Holders get more AI, and renters can pay for GPUs with it.</li>`,
};
/** Puts a page into the shared frame. A name in double braces that nothing fills stops the build. */
function page(name: string): string {
  const text = read(`web/pages/${name}.html`);
  const about = (key: string) => {
    const found = new RegExp(`<!-- ${key}: (.+) -->`).exec(text)?.[1];
    if (!found) throw new Error(`${name}: no ${key}`);
    return found;
  };
  const link = (key: string) => [about(key).split(" ")[0]!, about(key).split(" ").slice(1).join(" ")] as const;
  const [openhref, opentext] = link("open"), [nexthref, nexttext] = link("next");
  const search = ["home", "check", "public-reasons"].includes(name) ? '<div class="finder" data-find></div>' : "";
  const all: Record<string, string> = { ...fills, search, title: about("title"), description: about("description"), closing: about("closing"), openhref, opentext, nexthref, nexttext, main: text.replace(/<!-- .+ -->\r?\n/g, "") };
  const fill = (s: string): string => s.replace(/\{\{(\w+)\}\}/g, (_, key: string) => {
    if (all[key] === undefined) throw new Error(`${name}: nothing for ${key}`);
    return fill(all[key]);
  });
  // The first link to a page is the one in the menu.
  return fill(read("web/layout.html").replace("{{mark}}", mark).replace(`<a href="/${name}">`, `<a href="/${name}" aria-current="page">`));
}
write("index.html", page("home"));
// On a phone a table loses its head, so every cell of a wide table carries the name of its column.
const named = (html: string) =>
  html.replace(/<table><thead><tr>(.*?)<\/tr><\/thead><tbody>([\s\S]*?)<\/tbody>/g, (all, head: string, body: string) => {
    const names = [...head.matchAll(/<th>(.*?)<\/th>/g)].map((m) => m[1]!);
    if (names.length < 3) return all;
    const rows = body.replace(/<tr>([\s\S]*?)<\/tr>/g, (_row, cells: string) => {
      let at = 0;
      return `<tr>${cells.replace(/<t[dh]>/g, (tag) => { const i = at++; return i ? `${tag.slice(0, -1)} data-name="${names[i]}">` : tag; })}</tr>`;
    });
    return `<table><thead><tr>${head}</tr></thead><tbody>${rows}</tbody>`;
  });
for (const name of PAGES) write(`${name}/index.html`, named(page(name)));
// Lets the Android app open our site without an address bar.
const android = JSON.parse(read("data/android.json")) as { package: string; certificates: string[] };
mkdirSync(new URL(".well-known/", dist), { recursive: true });
write(".well-known/assetlinks.json", JSON.stringify([{ relation: ["delegate_permission/common.handle_all_urls"], target: { namespace: "android_app", package_name: android.package, sha256_cert_fingerprints: android.certificates } }]));
// Shows HEY Research that the project page there is ours.
write(".well-known/hey-research.txt", "tEn1WA_NFjLBQRQcTyGYw5eKEJPxeOcF");
copyFileSync(new URL(FONT, root), new URL("font.woff2", dist));
console.log(`Built dist/ with ${assets.length} assets and ${sources.length} sources.`);
