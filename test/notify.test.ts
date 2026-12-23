import assert from "node:assert/strict";
import { createPublicKey, generateKeyPairSync, verify } from "node:crypto";
import type { AddressInfo } from "node:net";
import { test } from "node:test";
import { makeChatServer, type Options } from "../src/chat/server.ts";
import { makeFollow, type FollowOptions, type Followers } from "../src/notify/follow.ts";
import { news, type Followed } from "../src/notify/news.ts";
import { isPushAddress, makeSender } from "../src/notify/push.ts";
import type { Period, Reason } from "../src/reasons/types.ts";

const key = generateKeyPairSync("ec", { namedCurve: "P-256" }).privateKey.export({ format: "der", type: "pkcs8" }).toString("base64");
const phone = "https://fcm.googleapis.com/fcm/send/abc", laptop = "https://updates.push.services.mozilla.com/wpush/v2/xyz";

test("only the message services of browsers are called", () => {
  for (const good of [phone, laptop, "https://web.push.apple.com/Q1", "https://wns2-by3p.notify.windows.com/w/?token=a"]) assert.equal(isPushAddress(good), true, good);
  for (const bad of ["http://fcm.googleapis.com/a", "https://fcm.googleapis.com:8443/a", "https://fcm.googleapis.com.evil.com/a", "https://evilpush.apple.com/a", "https://x@fcm.googleapis.com/a", "https://127.0.0.1/a", "https://inside:8789/", "hello", `${phone}${"a".repeat(1000)}`])
    assert.equal(isPushAddress(bad), false, bad);
});

test("a message is empty, signed with our key and names no person", async () => {
  let sent: { url: string; init: RequestInit } | undefined, status = 201;
  const sender = makeSender(key, "https://orsako.com", (async (url: string, init: RequestInit) => { sent = { url, init }; return new Response(null, { status }); }) as unknown as typeof fetch, () => 1_800_000_000_000);
  assert.equal(await sender.send(phone), "sent");
  const headers = sent!.init.headers as Record<string, string>, [, token, k] = /^vapid t=(.+), k=(.+)$/.exec(headers["Authorization"]!)!;
  const [head, claims, signature] = token!.split(".");
  assert.equal(k, sender.publicKey);
  const raw = Buffer.from(k!, "base64url");
  assert.deepEqual([raw.length, raw[0]], [65, 4]);
  const open = createPublicKey({ format: "jwk", key: { kty: "EC", crv: "P-256", x: raw.subarray(1, 33).toString("base64url"), y: raw.subarray(33).toString("base64url") } });
  assert.equal(verify("sha256", Buffer.from(`${head}.${claims}`), { key: open, dsaEncoding: "ieee-p1363" }, Buffer.from(signature!, "base64url")), true);
  assert.deepEqual(JSON.parse(Buffer.from(claims!, "base64url").toString()), { aud: "https://fcm.googleapis.com", exp: 1_800_043_200, sub: "https://orsako.com" });
  assert.equal(sent!.init.body, undefined);
  assert.equal(sent!.init.redirect, "error");
  for (const [s, said] of [[404, "gone"], [410, "gone"], [429, "failed"], [500, "failed"]] as const) {
    status = s;
    assert.equal(await sender.send(phone), said);
  }
  sent = undefined;
  assert.equal(await sender.send("https://127.0.0.1/a"), "gone");
  assert.equal(sent, undefined);
});

function setUp(o: Partial<FollowOptions> = {}) {
  const at = { time: "2026-12-22T13:30:00Z", newest: { "crypto:aave|revenue": "2026-11-30", "stock:1|revenue": "2026-09-30" } as Record<string, string>, says: "sent" as "sent" | "gone" | "failed" };
  const sent: string[] = [];
  let kept: Followers | undefined;
  const follow = makeFollow({
    sender: { publicKey: "k", send: async (a) => { sent.push(a); return at.says; } },
    newest: async (id) => { const end = at.newest[id]; if (!end) throw new Error("no"); return end; },
    load: () => kept, save: (all) => { kept = structuredClone(all); }, now: () => new Date(at.time), ...o,
  });
  return { at, sent, follow, kept: () => kept ?? {} };
}
const aave = { "crypto:aave|revenue": "2026-11-30" };

test("a browser is woken once for a new number, and not again", async () => {
  const { at, sent, follow, kept } = setUp();
  assert.deepEqual(await follow.follow(phone, { ...aave, "crypto:none|revenue": "2026-11-30" }), { ids: ["crypto:aave|revenue"] });
  await follow.follow(laptop, { "stock:1|revenue": "2026-09-30" });
  assert.deepEqual(sent.splice(0), [phone, laptop], "each gets one message that says it works");
  await follow.follow(phone, aave);
  await follow.tick();
  assert.deepEqual(sent, [], "nothing new, nothing sent");
  at.newest["crypto:aave|revenue"] = "2026-12-31";
  at.time = "2027-01-02T09:30:00Z";
  await follow.tick();
  assert.deepEqual(sent, [], "not at this hour");
  at.time = "2027-01-02T13:30:00Z";
  assert.deepEqual(await follow.tick(), { sent: 1, gone: 0, failed: 0 });
  at.time = "2027-01-02T14:30:00Z";
  await follow.tick();
  assert.deepEqual(sent, [phone]);
  assert.equal(kept()[phone]!.ends["crypto:aave|revenue"], "2026-12-31");
  assert.doesNotMatch(JSON.stringify(kept()), /ALIVE|above|statement/);
});

test("a failed message is tried again, and a browser that is gone is forgotten", async () => {
  const { at, sent, follow, kept } = setUp();
  await follow.follow(phone, aave);
  at.newest["crypto:aave|revenue"] = "2026-12-31";
  at.says = "failed";
  assert.equal((await follow.tick()).failed, 1);
  at.says = "sent";
  assert.equal((await follow.tick()).sent, 1);
  // A source that goes down must not wake anyone, and must not lose what was seen.
  delete at.newest["crypto:aave|revenue"];
  at.time = "2027-01-03T13:30:00Z";
  assert.equal((await follow.tick()).sent, 0);
  at.newest["crypto:aave|revenue"] = "2027-01-31";
  at.says = "gone";
  assert.equal((await follow.tick()).gone, 1);
  assert.deepEqual(kept(), {});
  assert.equal(sent.length, 4);
});

test("turning off deletes at once, old browsers are forgotten, and there is a limit", async () => {
  const { at, follow, kept } = setUp({ most: 1 });
  await follow.follow(phone, aave);
  assert.equal(await follow.follow(laptop, aave), "full");
  follow.stop(phone);
  assert.deepEqual(kept(), {});
  assert.equal(await follow.follow(phone, { "crypto:none|revenue": "2026-11-30" }), "nothing");
  at.says = "gone";
  assert.equal(await follow.follow(phone, aave), "refused");
  assert.deepEqual(kept(), {});
  at.says = "sent";
  await follow.follow(phone, aave);
  at.time = "2027-07-01T13:30:00Z";
  await follow.tick();
  assert.deepEqual(kept(), {});
});

const period = (end: string, usd: number): Period => ({ end, knownOn: end, usd, proofUrl: "https://example.com" });
const reason = (asset: string, above: number): Reason => ({
  id: asset, asset, statement: `I hold ${asset}.`, evidence: { source: "llama", slug: asset.toLowerCase(), name: asset, measure: "revenue" },
  test: { metric: "usd", above }, failuresToKill: 2, registeredOn: "2026-01-01", expiresOn: "2027-12-31",
});
const followed = (asset: string, above: number): Followed => ({ id: `crypto:${asset.toLowerCase()}|revenue`, reason: reason(asset, above), status: "ALIVE", end: "2026-11-30" });
const numbers = (asset: string, last: number) => ({ id: "x", evidence: reason(asset, 0).evidence, periods: [period("2026-11-30", 100), period("2026-12-31", last)] });

test("the browser says what a new number did to each reason", () => {
  const list = [followed("AAVE", 50), followed("UNI", 50)];
  const one = news(list, [numbers("AAVE", 20)], "2027-01-02");
  assert.equal(one.title, "AAVE: your reason was alive and is now weakened");
  assert.match(one.body!, /\$20/);
  assert.deepEqual(one.list.map((f) => [f.status, f.end]), [["WEAKENED", "2026-12-31"], ["ALIVE", "2026-11-30"]]);
  assert.deepEqual(news(one.list, [numbers("AAVE", 20)], "2027-01-02").title, undefined, "said once");
  assert.equal(news(list, [numbers("AAVE", 90)], "2027-01-02").title, "AAVE: new number, your reason is still alive");
  const both = news(list, [numbers("UNI", 90), numbers("AAVE", 20)], "2027-01-02");
  assert.equal(both.title, "One of your reasons changed");
  assert.equal(both.body, "AAVE: was alive, now weakened\nUNI: still alive");
});

test("the server follows a browser only from our own page, and says no without a key", async () => {
  const { follow, kept } = setUp();
  const run = async (o: Partial<Options>, work: (ask: (path: string, body?: object, headers?: Record<string, string>) => Promise<Response>) => Promise<void>) => {
    const server = makeChatServer({ desk: {} as Options["desk"], rents: async () => [], source: async () => { throw new Error("no"); }, call: async () => ({ message: {} }), loadSpend: () => undefined, saveSpend: () => {}, dailyUsd: 1, perVisitor: 5, ...o });
    await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
    const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    try {
      await work((path, body, headers = {}) => fetch(`${base}${path}`, body ? { method: "POST", headers: { "Content-Type": "application/json", "Sec-Fetch-Site": "same-origin", ...headers }, body: JSON.stringify(body) } : {}));
    } finally {
      server.close();
      server.closeAllConnections();
    }
  };
  await run({ follow }, async (ask) => {
    assert.deepEqual(await (await ask("/api/notify")).json(), { key: "k" });
    const good = { address: phone, ends: aave };
    assert.equal((await ask("/api/notify", good, { "Sec-Fetch-Site": "cross-site" })).status, 403);
    assert.equal((await ask("/api/notify", { ...good, address: "https://inside:8789/rent/list" })).status, 400);
    assert.equal((await ask("/api/notify", { address: phone, ends: { "crypto:aave|revenue": "soon" } })).status, 400);
    assert.equal((await ask("/api/notify", { address: phone, ends: Object.fromEntries(Array.from({ length: 31 }, (_, i) => [`stock:${i}|revenue`, "2026-09-30"])) })).status, 400);
    assert.deepEqual(kept(), {});
    assert.deepEqual(await (await ask("/api/notify", good)).json(), { ids: ["crypto:aave|revenue"] });
    assert.equal(Object.keys(kept()).length, 1);
    assert.equal((await ask("/api/notify/off", { address: phone })).status, 200);
    assert.deepEqual(kept(), {});
  });
  await run({}, async (ask) => {
    assert.equal((await ask("/api/notify")).status, 404);
    assert.equal((await ask("/api/notify", { address: phone, ends: aave })).status, 404);
  });
});
