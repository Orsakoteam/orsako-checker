/** Says whether our own price for a GPU is worth paying. It must stay honest when another place costs less. */
export type Price = { where: string; perHour: number; available: boolean };
export type Weighed = { status: "ALIVE" | "WEAKENED" | "DEAD" | "UNKNOWN"; text: string; within: boolean };

const money = (n: number) => `$${n.toFixed(2)}`;
/** `others` is undefined when today's prices could not be read. `most` is undefined until the visitor sets a limit. */
export function weigh(name: string, ours: number, others: readonly Price[] | undefined, most?: number): Weighed {
  const best = others?.filter((x) => x.available).sort((a, b) => a.perHour - b.perHour)[0], cheaper = best && best.perHour < ours ? best : undefined;
  if (most !== undefined && ours > most) {
    if (best && best.perHour <= most) return { status: "DEAD", within: false, text: `Do not rent it here. Ours costs ${money(ours)} an hour, above your limit. ${best.where} has one for ${money(best.perHour)}.` };
    return { status: "DEAD", within: false, text: `Not today. The cheapest free ${name} we found costs ${money(cheaper?.perHour ?? ours)} an hour, above your limit.` };
  }
  const start = most === undefined ? "" : "Within your limit. ";
  if (!others) return { status: "UNKNOWN", within: true, text: `${start}Today's prices on Akash could not be read, so we cannot say whether ${money(ours)} an hour is good.` };
  if (!others.length) return { status: "UNKNOWN", within: true, text: `${start}We have no price on Akash to compare our ${money(ours)} an hour with.` };
  if (!best) return { status: "UNKNOWN", within: true, text: `${start}Akash has no free ${name} right now, so there is nothing to compare our ${money(ours)} an hour with.` };
  if (cheaper) return { status: "WEAKENED", within: true, text: `${most === undefined ? "" : "Within your limit, but not the lowest price. "}${cheaper.where} costs less today: ${money(cheaper.perHour)} an hour. Ours costs ${money(ours)}.` };
  return { status: "ALIVE", within: true, text: `${start}No free ${name} on Akash costs less than our ${money(ours)} an hour.` };
}
