import type { Market } from "../coins/market.ts";
import type { Facts, Power } from "./facts.ts";

export type Level = "bad" | "careful" | "good" | "note";
export type Finding = { level: Level; title: string; text: string };
/** `clear` means that these checks found no trouble. It never means that a token is safe. */
export type Verdict = "danger" | "careful" | "clear" | "unknown";
/** A token that we know by its address, from data/tokens.json. */
export type Known = { address: string; symbol: string; name: string; kind: "stock" | "fund" | "dollar" | "coin"; asset: string | null };
export type Scan = { address: string; name: string; symbol: string; kind?: Known["kind"]; asset?: string; verdict: Verdict; findings: Finding[]; cash: number; volume: number; link?: string };

/** Below this, one ordinary sale empties the pool. */
const LITTLE_CASH = 1000;
/** Trade of this many times the money in the pools, in one day, is hard to do with real buyers. */
const FAKE_TURNOVER = 100, FAKE_VOLUME = 100_000;
/** This many purchases with next to no sales is what a token that cannot be sold looks like. */
const MANY_BUYS = 30, BUYS_PER_SALE = 20;
/** From this many real sales in a day on, a failed simulation says more about the simulation. */
const REAL_SALES = 5;
const HIGH_FEE = 10, TRAP_FEE = 50, CROWDED = 50;

const usd = (n: number) => n.toLocaleString("en", { style: "currency", currency: "USD", maximumFractionDigits: 0 });
const pct = (n: number) => `${n.toFixed(n < 10 ? 1 : 0)}%`;
const CAN: Record<Power, string> = { code: "replace the token's code", mint: "make more units", pause: "stop all transfers", block: "block a wallet", fee: "change the fee" };
const listed = (items: string[]) => (items.length < 2 ? items.join("") : `${items.slice(0, -1).join(", ")} and ${items.at(-1)}`);

/** Cyrillic and Greek capitals that look like Latin ones, and the Latin letter each one passes for. */
const TWINS = new Map([..."АВЕКМНОРСТУХІЈЅԚԜҮΑΒΕΖΗΙΚΜΝΟΡΤΥΧ0"].map((letter, i) => [letter, "ABEKMHOPCTYXIJSQWYABEZHIKMNOPTYXO"[i]!]));
/** Letters in boxes and circles, and the letters that flags are made of. Each set runs from A to Z. */
const BOXED = [0x1f130, 0x1f150, 0x1f170, 0x1f1e6];
const unbox = (text: string) => [...text].map((c) => {
  const start = BOXED.find((s) => c.codePointAt(0)! >= s && c.codePointAt(0)! < s + 26);
  return start ? String.fromCharCode(65 + c.codePointAt(0)! - start) : c;
}).join("");
/** Tickers look alike on purpose, so spaces, signs, accents, upper case and foreign twins of a letter do not count. */
const plain = (text: string) => [...unbox(text).normalize("NFKD").toUpperCase().replace(/[^\p{L}\p{N}]|\p{Default_Ignorable_Code_Point}/gu, "")].map((c) => TWINS.get(c) ?? c).join("");
/** Scripts with letters that pass for Latin ones, and Latin letters outside the alphabet, such as small capitals. */
const odd = (text: string) => /[\p{Script=Cyrillic}\p{Script=Greek}\p{Script=Armenian}\p{Script=Cherokee}\p{Script=Lisu}\p{Script=Coptic}]|(?![A-Za-z])\p{Script=Latin}/u.test(text.normalize("NFKD"));

function whoItIs(address: string, f: Facts, known: Known[]): { finding?: Finding; me?: Known } {
  const me = known.find((k) => k.address.toLowerCase() === address.toLowerCase());
  if (me) return { me, ...(me.kind === "stock" || me.kind === "fund" ? { finding: { level: "good", title: `The real ${me.symbol} on Robinhood Chain`, text: "Its creation goes back to an address in Robinhood's own registry." } } : {}) };
  const same = known.filter((k) => plain(k.symbol) === plain(f.symbol)), stock = same.find((k) => k.kind === "stock" || k.kind === "fund" || k.kind === "dollar"), coin = same.find((k) => k.asset);
  if (stock) return { finding: { level: "bad", title: `This is not the real ${stock.symbol}`, text: `The real one has the address ${stock.address}.` } };
  if (coin) return { finding: { level: "careful", title: `Another ${coin.symbol} is better known`, text: `${coin.name} has the address ${coin.address}. Make sure you want this one.` } };
  const namesake = known.find((k) => k.kind !== "coin" && plain(k.name) === plain(f.name));
  if (namesake) return { finding: { level: "careful", title: `It has the name of ${namesake.symbol}`, text: `The real ${namesake.symbol} has the address ${namesake.address}.` } };
  if (odd(f.symbol) || odd(f.name)) return { finding: { level: "careful", title: "Its name has unusual letters", text: "Some of them look like the usual ones. That can be a way to pass for another token." } };
  return {};
}

function moneyIn(m: Market | undefined): Finding[] {
  if (m && m.cash < 1 && m.odd) return [{ level: "careful", title: "Its pools pay in a token that we do not know", text: "Sellers get no ETH, dollars or stock tokens from them. What you get back may be worth nothing." }];
  if (!m || m.cash < 1) return [{ level: "bad", title: "Nobody could buy it from you", text: "We found no pool with money in it, so there is nothing to sell into." }];
  const out: Finding[] = [];
  if (m.volume >= FAKE_VOLUME && m.volume > m.cash * FAKE_TURNOVER) out.push({ level: "bad", title: "The trading looks made up", text: `${usd(m.volume)} was traded in a day, but its pools hold only ${usd(m.cash)}.` });
  if (m.buys >= MANY_BUYS && m.buys > m.sells * BUYS_PER_SALE) out.push({ level: "careful", title: "Many buy it, almost nobody sells", text: `In the last day it was bought ${m.buys} times and sold ${m.sells} times. That can mean that a sale does not work.` });
  out.push(m.cash < LITTLE_CASH
    ? { level: "careful", title: `Only ${usd(m.cash)} in its pools`, text: "All sellers together cannot get more than that. A single sale can push the price down a lot." }
    : { level: "good", title: `${usd(m.cash)} in its pools`, text: "That is the money sellers can get. The token's own units are not counted." });
  return out;
}

function sale(f: Facts, sells: number): Finding {
  const t = f.trade;
  if (!t) return { level: "note", title: "We could not try a sale", text: "There was no pool to try it with, or the chain did not answer." };
  // Some tokens move only through their own trading contract. We cannot follow that, so it proves nothing.
  if (!t.works && t.side === "buy") return { level: "note", title: "We could not try a sale", text: `This token does not leave its pool in the usual way.${sells ? ` Others sold it ${sells} ${sells === 1 ? "time" : "times"} in the last day.` : ""}` };
  if (!t.works) return sells >= REAL_SALES
    ? { level: "careful", title: "Our simulated sale failed", text: `Others sold it ${sells} times in the last day, so some wallets can. Try a very small sale before you buy more.` }
    : { level: "bad", title: "It looks like it cannot be sold", text: "In a simulation we bought a little, and the sale a day later failed. Almost nobody sold it in the last day." };
  const most = Math.max(t.buy, t.sell);
  if (most >= HIGH_FEE) return { level: most >= TRAP_FEE ? "bad" : "careful", title: `A trade costs up to ${pct(most)}`, text: `Buying takes ${pct(t.buy)} and selling takes ${pct(t.sell)}, before the pool's own fee.` };
  if (t.uneven) return { level: "careful", title: "Our two test trades disagree", text: "One went through and the other could not buy. A token that treats buyers differently can stop a sale too." };
  if (t.alone) return { level: "note", title: "Only one of our two test trades gave an answer", text: "That one went through, but it is not enough to say that it can be sold. Try again in a minute." };
  return { level: "good", title: "It can be sold", text: most >= 0.1 ? `In a simulation, buying took ${pct(t.buy)} and selling took ${pct(t.sell)}.` : "In a simulation we bought a little and sold it a day later. The token kept nothing back." };
}

function rulers(f: Facts, me: Known | undefined): Finding {
  if (!f.powers.length) return { level: "good", title: "We found no owner powers", text: "We looked for ways to change the code, make units, stop transfers, block wallets or change fees. Unusual ones can be missed." };
  const text = `It can ${listed(f.powers.map((p) => CAN[p]))}.`;
  // An issuer needs these powers. They are worth knowing, but they do not point to a scam.
  if (me && me.kind !== "coin") return { level: "note", title: "The issuer keeps control", text };
  if (f.ruled === "no") return { level: "careful", title: "It says that nobody owns it", text: `Its code can ${listed(f.powers.map((p) => CAN[p]))}. The owner is given up, but another address could have the same rights.` };
  if (f.ruled === "unknown") return { level: "careful", title: "We cannot tell who controls it", text: `Its code can ${listed(f.powers.map((p) => CAN[p]))}, and it does not say who may do that.` };
  return { level: "careful", title: "Somebody still has power over it", text };
}

/** Turns what we read into a list that a person can act on. The same facts always give the same answer. */
export function scan(address: string, f: Facts, m: Market | undefined, known: Known[]): Scan {
  const { me, finding } = whoItIs(address, f, known), pooled = moneyIn(m);
  const findings = [...(finding ? [finding] : []), sale(f, m?.sells ?? 0), ...pooled, rulers(f, me)];
  if (f.topTen !== undefined && !(me && me.kind !== "coin")) findings.push(f.topTen > CROWDED
    ? { level: "careful", title: `Ten addresses hold ${pct(f.topTen)}`, text: "They can push the price down when they sell. Pools and burned units are not counted, but a lock can be one of them." }
    : { level: "good", title: `Ten biggest addresses hold ${pct(f.topTen)}`, text: "Pools and burned units are not counted." });
  const worst = (l: Level) => findings.some((x) => x.level === l);
  const order: Level[] = ["bad", "careful", "note", "good"];
  return {
    address, name: f.name, symbol: f.symbol, ...(me ? { kind: me.kind, ...(me.asset ? { asset: me.asset } : {}) } : {}),
    verdict: worst("bad") ? "danger" : worst("careful") ? "careful" : f.trade?.works && !f.trade.alone ? "clear" : "unknown",
    findings: findings.toSorted((a, b) => order.indexOf(a.level) - order.indexOf(b.level)),
    cash: m?.cash ?? 0, volume: m?.volume ?? 0, ...(m ? { link: m.link } : {}),
  };
}
