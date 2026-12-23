import { z } from "zod";
import type { Reason, Status, Verdict } from "../reasons/types.ts";

// The verdict is decided before this file runs. The AI only explains it, and its text is
// thrown away when it contains anything the facts do not.
export type Facts = { asset: string; reason: string; status: Status; before: Status | null; result: string; /** Missing in notes written before December 22, 2026. */ context?: string };
export type Note = Facts & { id: string; day: string; text: string; by: "ai" | "template"; proofUrl: string | null };
export type Ask = (system: string, user: string) => Promise<string>;

const SYSTEM = `You write one short public note about whether a written reason for holding an asset is still true.
The status was already decided by fixed rules. Explain it; never question or change it.
Use only the facts in the JSON you receive. Do not add numbers, causes, forecasts or news.
WEAKENED means the latest number missed the condition once. DEAD means it missed too many times in a row.
Never name a status other than the one given, not even to say it does not apply.
The reader already sees "result" right above your note, so never repeat it. Say what "context" adds: the history of the number and what the next one decides.
When "context" is empty, say in one sentence what happened to the number.
A monthly number compares that one month with the daily average of the three months before it. Never write that it changed over three months.
A weekly number compares that one week with the average of the 13 weeks before it. Never write that it changed over 13 weeks. Numbers of GPUs come from Akash, one open network, so never write about all GPUs in the world.
Write "the reason", never "your reason" or "my reason".
Plain English, at most two sentences and 280 characters. No advice, hashtags, emoji, links or markdown.`;

const STATUSES: Status[] = ["ALIVE", "WEAKENED", "DEAD", "EXPIRED", "UNKNOWN"];
const numbers = (s: string) => (s.match(/\d+(?:[.,]\d+)*/g) ?? []).map((n) => Number(n.replaceAll(",", "")));

/** Returns what is wrong with the text, or undefined when it may be used. */
export function problemWith(text: string, facts: Facts): string | undefined {
  if (!text) return "it is empty";
  if (text.length > 280) return "it is too long";
  if (/https?:|www\.|[#*_`<>\[\]@]/i.test(text)) return "it has a link or markup";
  if (/\b(buy|sell|should|recommend|will|expect(ed)?|guarantee[ds]?)\b/i.test(text)) return "it reads as advice or a forecast";
  if (/\b(over|in|during|for|across) (the |its )?((previous|past|last|prior|preceding) )?three months\b(?! before)|three months (ending|to|through)\b/i.test(text)) return "it misstates what the number is compared with";
  const allowed = new Set(numbers(`${facts.reason} ${facts.result} ${facts.context ?? ""}`));
  const stranger = numbers(text).find((n) => !allowed.has(n));
  if (stranger !== undefined) return `the number ${stranger} is not in the facts`;
  const wrong = STATUSES.find((s) => s !== facts.status && s !== facts.before && new RegExp(`\\b${s}\\b`, "i").test(text));
  if (wrong) return `it mentions the status ${wrong}`;
  return undefined;
}

export async function writeNote(reason: Reason, verdict: Verdict, before: Status | null, day: string, ask?: Ask, more = "") {
  const facts: Facts = { asset: reason.asset, reason: reason.statement, status: verdict.status, before, result: verdict.why, context: more };
  const note = { id: reason.id, day, ...facts, proofUrl: verdict.period?.proofUrl ?? null };
  let rejected: string | undefined;
  if (ask) {
    try {
      const text = (await ask(SYSTEM, JSON.stringify(facts))).trim();
      rejected = problemWith(text, facts);
      if (!rejected) return { note: { ...note, text, by: "ai" } satisfies Note as Note };
    } catch (e) {
      rejected = (e as Error).message;
    }
  }
  return { note: { ...note, text: more || verdict.why, by: "template" } satisfies Note as Note, rejected };
}

const Reply = z.object({ choices: z.array(z.object({ message: z.object({ content: z.string().nullable() }) })).min(1) });

/** Sends only the facts above. No header names this project or its owner. */
export const openRouter = (key: string, model: string, send: typeof fetch = fetch): Ask => async (system, user) => {
  const res = await send("https://openrouter.ai/api/v1/chat/completions", {
    method: "POST",
    headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
    body: JSON.stringify({ model, max_tokens: 1000, messages: [{ role: "system", content: system }, { role: "user", content: user }] }),
    signal: AbortSignal.timeout(60_000),
  });
  if (!res.ok) throw new Error(`OpenRouter answered ${res.status}`);
  return Reply.parse(await res.json()).choices[0]!.message.content ?? "";
};
