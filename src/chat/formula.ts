import type { Period } from "../reasons/types.ts";

// The AI may invent a formula, but this code does the arithmetic. Nothing here runs as a program:
// only numbers, + - * / < > and the functions below are understood.
const FUNCTIONS = ["last", "nth", "avg", "min", "max", "sum"];
export const FORMULA_HELP =
  "Series: usd (dollars per period), growth (percent). Functions: last(usd) newest; nth(usd,4) the value 4 periods before the newest; " +
  "avg(usd,4), min(usd,4), max(usd,4), sum(usd,4) over the newest 4. Operators: + - * / ( ) and one < or > giving 1 or 0. Never add a plain number to dollars. The unit must match the result: usd for dollars, percent or ratio for dollars divided by dollars, yesno for < or >. Example: (last(usd)/nth(usd,4)-1)*100";

export type Unit = "usd" | "percent" | "ratio" | "yesno";

export function runFormula(formula: string, periods: Period[], unit: Unit): number {
  if (formula.length > 200) throw new Error("The formula is too long");
  const tokens = formula.match(/\d+(?:\.\d+)?|[a-z]+|\S/g) ?? [];
  let at = 0;
  const peek = () => tokens[at];
  const take = (want?: string) => {
    const t = tokens[at++];
    if (t === undefined || (want !== undefined && t !== want)) throw new Error(`Expected ${want ?? "more"} but found ${t ?? "the end"}`);
    return t;
  };
  const isNumber = (t: string | undefined) => t !== undefined && /^\d/.test(t);

  function call(name: string): number {
    take("(");
    const series = take();
    if (series !== "usd" && series !== "growth") throw new Error(`Unknown series ${series}`);
    let n: number | undefined;
    if (peek() === ",") {
      take();
      const t = take();
      if (!/^\d+$/.test(t)) throw new Error("The second value must be a whole number");
      n = Number(t);
    }
    take(")");
    if (name !== "last" && n === undefined) throw new Error(`${name} needs a number of periods`);
    const from = name === "last" ? 1 : name === "nth" ? n! + 1 : n!;
    if (from < 1 || from > periods.length) throw new Error(`Only ${periods.length} periods are available`);
    const part = periods.slice(-from).map((p) => (series === "usd" ? p.usd : p.growthPct));
    const used = name === "last" || name === "nth" ? part.slice(0, 1) : part;
    if (used.some((v) => v === undefined)) throw new Error("A period in that range has no growth number");
    const v = used as number[];
    const sum = v.reduce((a, b) => a + b, 0);
    return name === "avg" ? sum / v.length : name === "min" ? Math.min(...v) : name === "max" ? Math.max(...v) : sum;
  }
  // `dollars` is the power of dollars in a value: 1 for an amount, 0 for a plain number or a percentage.
  type Value = { n: number; dollars: number };
  const same = (a: Value, b: Value) => {
    if (a.dollars !== b.dollars) throw new Error("This mixes dollars with plain numbers. Divide two dollar amounts first");
  };
  function atom(): Value {
    const t = take();
    if (t === "-") {
      const v = atom();
      return { ...v, n: -v.n };
    }
    if (t === "(") {
      const v = add();
      take(")");
      return v;
    }
    if (isNumber(t)) return { n: Number(t), dollars: 0 };
    if (FUNCTIONS.includes(t)) {
      const dollars = tokens[at + 1] === "usd" ? 1 : 0;
      return { n: call(t), dollars };
    }
    throw new Error(`Unknown word ${t}`);
  }
  function multiply(): Value {
    let v = atom();
    while (peek() === "*" || peek() === "/") {
      const times = take() === "*", w = atom();
      v = times ? { n: v.n * w.n, dollars: v.dollars + w.dollars } : { n: v.n / w.n, dollars: v.dollars - w.dollars };
    }
    return v;
  }
  function add(): Value {
    let v = multiply();
    while (peek() === "+" || peek() === "-") {
      const plus = take() === "+", w = multiply();
      same(v, w);
      v = { n: plus ? v.n + w.n : v.n - w.n, dollars: v.dollars };
    }
    return v;
  }
  const first = add();
  let value = first.n;
  const compares = peek() === "<" || peek() === ">";
  if (compares) {
    const less = take() === "<", limit = at, w = add();
    // A written amount such as 50000000 may be compared with dollars.
    if (!(at === limit + 1 && isNumber(tokens[limit]))) same(first, w);
    value = Number(less ? first.n < w.n : first.n > w.n);
  }
  if (at < tokens.length) throw new Error(`Did not understand ${peek()}`);
  if (compares !== (unit === "yesno")) throw new Error("Use the unit yesno with < or >, and only then");
  if (!compares && first.dollars !== (unit === "usd" ? 1 : 0)) throw new Error(`The result is not in the unit ${unit}`);
  if (!Number.isFinite(value)) throw new Error("The result is not a number");
  return value;
}
