// The switch for messages on "Your reasons". Off until someone turns it on.
import type { Followed } from "../src/notify/news.ts";
import { toast } from "./motion.ts";

const BOX = "orsako-follow", ENTRY = "/_follow", TOLD = "/_told", MOST = 30;
type Saved = { list: Followed[]; welcomed: boolean };
/** What our server was last told. Kept apart from the rest, which the service worker may write at the same moment. */
type Told = { address: string; day: string; ends: string };
/** `list` can be followed, `later` are ids whose numbers did not load this time, and `all` counts every kept reason. */
export type Wanted = { list: Followed[]; later: string[]; all: number };

const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
const apple = /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
const able = "serviceWorker" in navigator && "PushManager" in window && "Notification" in window && "caches" in window;

const take = async <T>(entry: string) => (await (await caches.open(BOX)).match(entry))?.json() as Promise<T> | undefined;
const put = async (entry: string, value: object) => (await caches.open(BOX)).put(entry, new Response(JSON.stringify(value)));
const saved = () => take<Saved>(ENTRY), store = (s: Saved) => put(ENTRY, s);
async function post(path: string, body: object): Promise<any> {
  const res = await fetch(path, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }), reply = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(typeof reply.error === "string" ? reply.error : "Our server did not answer. Try again in a minute.");
  return reply;
}
const bytes = (text: string) => Uint8Array.from(atob(text.replaceAll("-", "+").replaceAll("_", "/")), (c) => c.charCodeAt(0));
async function serverKey(): Promise<Uint8Array<ArrayBuffer>> {
  const res = await fetch("/api/notify");
  if (!res.ok) throw new Error("Messages are not available right now. Try again later.");
  return bytes(((await res.json()) as { key: string }).key);
}

export function setUpNotify(wanted: () => Wanted) {
  const box = $("tell"), flip = $<HTMLButtonElement>("tell-switch"), title = $("tell-title"), text = $("tell-text");
  let on = false, busy = false, timer = 0;

  const current = async () => (await (await navigator.serviceWorker.getRegistration("/"))?.pushManager.getSubscription()) ?? undefined;

  function draw() {
    const { list, later, all } = wanted(), count = Math.min(MOST, list.length + later.length);
    box.hidden = all === 0;
    flip.hidden = !able || Notification.permission === "denied";
    flip.setAttribute("aria-checked", String(on));
    flip.disabled = busy;
    box.toggleAttribute("data-on", on);
    if (!able && apple) {
      title.textContent = "Get a message when a new number comes in";
      text.textContent = "On iPhone and iPad this works from the Home Screen. Tap Share, then “Add to Home Screen”, and open Orsako there. That copy starts empty, so keep your reasons in it again.";
    } else if (!able) {
      title.textContent = "This browser cannot show messages";
      text.textContent = "Open this page now and then instead. It checks every reason again on each visit.";
    } else if (Notification.permission === "denied") {
      title.textContent = "Your browser blocks our messages";
      text.textContent = "Allow notifications for this site in your browser's settings, then load this page again.";
    } else if (on) {
      title.textContent = "You get a message when a new number comes in";
      text.textContent = count === 0 ? "None of these can change any more, so there is nothing to follow." :
        `${count === all ? (all === 1 ? "We follow the number behind this reason" : `We follow the numbers behind ${all === 2 ? "both" : `all ${all}`} reasons`) : `We follow the numbers behind ${count} of ${all} reasons. The others are finished or cannot be followed`}. At most one message a day.`;
    } else {
      title.textContent = "Get a message when a new number comes in";
      text.textContent = "It says whether your reason still holds, even when this page is closed. No account and no email.";
    }
    $("tell-more").hidden = !able || Notification.permission === "denied";
  }

  /** Tells our server which numbers this browser follows. Nothing else is sent. */
  async function tell(address: string): Promise<void> {
    const before = await saved(), last = await take<Told>(TOLD), { list, later } = wanted();
    // The numbers of a reason may not have loaded this time. What we knew about it stays.
    const next = [...list, ...(before?.list ?? []).filter((f) => later.includes(f.id) && !list.some((x) => x.id === f.id))].slice(0, MOST);
    const ends: Record<string, string> = {};
    for (const f of next) if (!ends[f.id] || f.end < ends[f.id]!) ends[f.id] = f.end;
    const told: Told = { address, day: new Date().toISOString().slice(0, 10), ends: JSON.stringify(ends) }, known = last?.address === address;
    // A browser that is new to our server gets a first message that says it works.
    await store({ list: next, welcomed: known && Boolean(before?.welcomed) });
    if (known && last.day === told.day && last.ends === told.ends) return;
    if (next.length) await post("/api/notify", { address, ends });
    else await post("/api/notify/off", { address });
    if (next.length) await put(TOLD, told);
    else await (await caches.open(BOX)).delete(TOLD);
  }

  async function subscribe(): Promise<PushSubscription> {
    const key = await serverKey();
    await navigator.serviceWorker.register("/sw.js");
    const at = await navigator.serviceWorker.ready;
    try {
      return await at.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: key });
    } catch {
      throw new Error("This browser's message service is switched off or cannot be reached.");
    }
  }

  async function turnOff(): Promise<void> {
    const sub = await current(), address = sub?.endpoint;
    await sub?.unsubscribe();
    await caches.delete(BOX);
    await (await navigator.serviceWorker.getRegistration("/"))?.unregister();
    on = false;
    // When this does not arrive, the address is dead anyway, and our server drops it at the next message.
    if (address) await post("/api/notify/off", { address }).catch(() => undefined);
  }

  async function turn(): Promise<void> {
    if (busy) return;
    busy = true;
    draw();
    try {
      if (on) {
        await turnOff();
        toast("Messages are off. Our server has deleted what it kept for them.");
      } else if ((await Notification.requestPermission()) === "granted") {
        await tell((await subscribe()).endpoint);
        on = true;
      } else if (Notification.permission !== "denied") toast("Your browser did not get your permission, so messages stay off.");
    } catch (e) {
      if (!on) await turnOff().catch(() => undefined);
      toast((e as Error).message);
    }
    busy = false;
    draw();
  }
  flip.addEventListener("click", () => void turn());

  async function look(): Promise<void> {
    if (!able || Notification.permission !== "granted") return;
    const sub = await current();
    if (!sub || !(await saved())) return;
    on = true;
    draw();
    const key = await serverKey(), mine = new Uint8Array(sub.options.applicationServerKey ?? new ArrayBuffer(0));
    // Our server has a new key, so the old address no longer accepts us.
    if (key.some((b, i) => b !== mine[i])) {
      await sub.unsubscribe();
      return tell((await subscribe()).endpoint);
    }
    await tell(sub.endpoint);
  }

  draw();
  return {
    /** Call this once the numbers are there. Without it, nothing is sent. */
    start: () => void look().catch(() => undefined),
    state: (): "on" | "off" | "unable" => (on ? "on" : able && Notification.permission !== "denied" ? "off" : "unable"),
    async turnOn(): Promise<void> {
      if (!on) await turn();
    },
    /** Call this after every change of the kept reasons. */
    update() {
      draw();
      if (!on || busy) return;
      clearTimeout(timer);
      timer = window.setTimeout(() => void current().then((sub) => sub && tell(sub.endpoint)).catch(() => undefined), 800);
    },
  };
}
