// The service worker. It exists only while messages are turned on, and it does nothing but show them.
// The build puts judge.ts and news.ts in front of it, because not every browser lets a worker import.
import { news, type Followed } from "../src/notify/news.ts";

type Waiting = Event & { waitUntil: (work: Promise<unknown>) => void };
type Saved = { list: Followed[]; welcomed: boolean };
const worker = self as unknown as {
  registration: ServiceWorkerRegistration;
  clients: { matchAll: (o: object) => Promise<{ url: string; focus: () => Promise<unknown>; navigate: (url: string) => Promise<unknown> }[]>; openWindow: (url: string) => Promise<unknown> };
  addEventListener: (type: string, run: (event: any) => void) => void;
};
/** The app has its own address now, but this file also serves the copy that older subscriptions still use. */
const HOME = location.hostname.startsWith("app.") ? "/" : "/app";
const BOX = "orsako-follow", ENTRY = "/_follow";
const post = (path: string, body: object) => fetch(path, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });

async function saved(): Promise<Saved | undefined> {
  return (await (await caches.open(BOX)).match(ENTRY))?.json() as Promise<Saved> | undefined;
}
async function store(s: Saved): Promise<void> {
  await (await caches.open(BOX)).put(ENTRY, new Response(JSON.stringify(s)));
}

/** The message that woke us is empty. What to say is worked out here, from the reasons in this browser. */
async function words(): Promise<{ title: string; body: string; view?: string }> {
  const plain = { title: "New numbers for your reasons", body: "Open Orsako to see whether they still hold." };
  const s = await saved();
  if (!s) return plain;
  if (!s.welcomed) {
    await store({ ...s, welcomed: true });
    return { title: "Messages are on", body: `You hear from us when a new number comes in for ${s.list.length === 1 ? s.list[0]!.reason.asset : `one of your ${s.list.length} reasons`}.` };
  }
  try {
    const res = await post("/api/numbers", { ids: [...new Set(s.list.map((f) => f.id))] });
    if (!res.ok) return plain;
    const found = news(s.list, ((await res.json()) as { sources: Parameters<typeof news>[1] }).sources, new Date().toISOString().slice(0, 10));
    await store({ ...s, list: found.list });
    return { ...(found.title ? { title: found.title, body: found.body ?? "" } : plain), ...(s.list.every((f) => f.wallet) ? { view: "wallet" } : {}) };
  } catch {
    return plain;
  }
}

worker.addEventListener("install", () => void (self as unknown as { skipWaiting: () => void }).skipWaiting());
worker.addEventListener("push", (event: Waiting) => {
  event.waitUntil(words().then(({ title, body, view = "yours" }) => worker.registration.showNotification(title, { body, icon: "/icon-192.png", badge: "/badge.png", tag: "orsako", data: `${HOME}#${view}` })));
});
worker.addEventListener("notificationclick", (event: Waiting & { notification: Notification }) => {
  event.notification.close();
  event.waitUntil(worker.clients.matchAll({ type: "window", includeUncontrolled: true }).then(async (open) => {
    const app = open.find((c) => new URL(c.url).pathname === HOME);
    // A new tab when the app cannot be moved from here, which some browsers refuse.
    const to = (event.notification.data as string | undefined) ?? `${HOME}#yours`;
    if (!app) return worker.clients.openWindow(to);
    await app.focus();
    return app.navigate(to).catch(() => undefined);
  }));
});
/** The browser gave us a new address by itself. The old one stops working, so our server is told. */
worker.addEventListener("pushsubscriptionchange", (event: Waiting & { oldSubscription?: PushSubscription; newSubscription?: PushSubscription }) => {
  event.waitUntil((async () => {
    const s = await saved(), key = event.oldSubscription?.options.applicationServerKey;
    const next = event.newSubscription ?? (key ? await worker.registration.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: key }) : undefined);
    if (!s || !next) return;
    await store({ ...s, welcomed: false });
    // Several reasons can share one source: the earliest end is the one to follow, as on the page.
    const ends: Record<string, string> = {};
    for (const f of s.list) if (!ends[f.id] || f.end < ends[f.id]!) ends[f.id] = f.end;
    await post("/api/notify", { address: next.endpoint, ends });
    if (event.oldSubscription) await post("/api/notify/off", { address: event.oldSubscription.endpoint });
  })());
});
