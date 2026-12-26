/** Where the number behind a reason comes from. `name` and `measure` are display only. */
export type Evidence = { name: string; measure: string } & (
  /** Foreign companies report to the SEC once a year, often in another currency. Dollars when `currency` is missing. */
  | { source: "sec"; cik: number; tag: string; every?: "year"; currency?: string }
  /** Monthly revenue at the Taiwan Stock Exchange. */
  | { source: "twse"; code: string; currency: string }
  | { source: "llama"; slug: string }
  /** GPUs on the open network Akash, per week: what one costs an hour, or how many are rented. */
  | { source: "akash"; gpu: string; unit: "hour" | "gpus" }
  /** The money in the pools of a coin on Robinhood Chain, read once a day. The coin's own units are not counted. */
  | { source: "pool"; token: string }
);

/** A machine-checkable reason for holding an asset. No free text decides the outcome. */
export type Reason = {
  id: string;
  /** Ticker being held. May differ from the company or project the evidence is about. */
  asset: string;
  /** Human wording. Display only, never evaluated. */
  statement: string;
  evidence: Evidence;
  test: { metric: "growthPct" | "usd"; above: number };
  /** Consecutive failing periods before the reason is DEAD. */
  failuresToKill: number;
  registeredOn: string;
  expiresOn: string;
};

/**
 * One measured quarter or year (stocks), calendar month (crypto, Taiwan) or week (GPUs).
 * `usd` is in the evidence's own currency when that has one, and in dollars otherwise. For GPUs it
 * is the average over the week: dollars an hour, or a number of GPUs.
 * `growthPct` compares a quarter with the same quarter a year earlier, and a month with
 * the daily average of the three months before it. A week is compared with the 13 weeks before it.
 */
export type Period = { end: string; knownOn: string; usd: number; growthPct?: number; proofUrl: string };

export type Status = "ALIVE" | "WEAKENED" | "DEAD" | "EXPIRED" | "UNKNOWN";

export type Verdict = { status: Status; why: string; measured?: number; period?: Period };

/** One entry of SEC companyconcept data. */
export type SecFact = { start?: string; end: string; val: number; accn: string; form: string; filed: string };

export type Quarter = { end: string; usd: number; filed: string; accn: string; form: string };
