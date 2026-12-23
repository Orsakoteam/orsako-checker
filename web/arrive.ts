// Brings over what this browser kept while the app was at orsako.com/app. See handover.ts.
const OLD = "https://orsako.com", DONE = "orsako.arrived", STORES = { reasons: "orsako.reasons.v1", rents: "orsako.rent.v1" } as const;

const list = (text: unknown): unknown[] => {
  try {
    const x: unknown = typeof text === "string" ? JSON.parse(text) : [];
    return Array.isArray(x) ? x : [];
  } catch {
    return [];
  }
};
/** Adds the old entries behind the new ones, and leaves out those that are there already. */
export function merged(now: unknown[], old: unknown[]): unknown[] {
  const have = new Set(now.map((x) => JSON.stringify(x)));
  return [...now, ...old.filter((x) => !have.has(JSON.stringify(x)))];
}

/** Runs until it has worked once. `came` is called when something was added to this browser. */
export function arrive(came: (messages: boolean) => void): void {
  if (location.hostname !== "app.orsako.com") return;
  try {
    if (localStorage.getItem(DONE)) return;
  } catch {
    return;
  }
  const frame = document.createElement("iframe");
  frame.hidden = true;
  frame.src = `${OLD}/handover`;
  addEventListener("message", function take(e: MessageEvent) {
    if (e.origin !== OLD || e.source !== frame.contentWindow || e.data?.orsako !== "handover") return;
    removeEventListener("message", take);
    let added = false;
    try {
      for (const [name, key] of Object.entries(STORES)) {
        const now = list(localStorage.getItem(key)), all = merged(now, list(e.data[name]));
        if (all.length === now.length) continue;
        localStorage.setItem(key, JSON.stringify(all));
        added = true;
      }
      localStorage.setItem(DONE, "1");
    } catch {
      // Storage is full or switched off. The old address still has everything.
    }
    frame.remove();
    if (added) came(e.data.messages === true);
  });
  document.body.append(frame);
}
