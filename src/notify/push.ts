import { createPrivateKey, createPublicKey, sign } from "node:crypto";

// Web push without content: the message only wakes the visitor's own browser, which loads the numbers and
// judges the reasons itself. So neither we nor the browser's maker ever send what a reason says.

/** The message services of the browsers. Anything else is refused, so nobody can make our server call other addresses. */
const SERVICES = [/^fcm\.googleapis\.com$/, /^jmt17\.google\.com$/, /^updates\.push\.services\.mozilla\.com$/, /^([a-z0-9-]+\.)+push\.apple\.com$/, /^([a-z0-9-]+\.)+notify\.windows\.com$/];
export function isPushAddress(text: string): boolean {
  if (text.length > 1000 || !URL.canParse(text)) return false;
  const url = new URL(text);
  return url.protocol === "https:" && !url.port && !url.username && !url.password && SERVICES.some((s) => s.test(url.hostname));
}

export type Sender = {
  /** Browsers need this key to accept messages from us only. */
  publicKey: string;
  /** Sends one empty message. "gone" means that the browser no longer wants any. */
  send: (address: string) => Promise<"sent" | "gone" | "failed">;
};

/** `key` is a P-256 private key as base64 PKCS #8. `site` tells the message service who sends. */
export function makeSender(key: string, site: string, ask: typeof fetch = fetch, now = Date.now): Sender {
  const secret = createPrivateKey({ key: Buffer.from(key, "base64"), format: "der", type: "pkcs8" });
  const { x, y, crv } = createPublicKey(secret).export({ format: "jwk" });
  if (crv !== "P-256") throw new Error("NOTIFY_KEY is not a P-256 key");
  const publicKey = Buffer.concat([Buffer.from([4]), Buffer.from(x!, "base64url"), Buffer.from(y!, "base64url")]).toString("base64url");
  const part = (o: object) => Buffer.from(JSON.stringify(o)).toString("base64url");
  return {
    publicKey,
    async send(address) {
      if (!isPushAddress(address)) return "gone";
      const head = `${part({ typ: "JWT", alg: "ES256" })}.${part({ aud: new URL(address).origin, exp: Math.floor(now() / 1000) + 12 * 3600, sub: site })}`;
      const token = `${head}.${sign("sha256", Buffer.from(head), { key: secret, dsaEncoding: "ieee-p1363" }).toString("base64url")}`;
      try {
        const res = await ask(address, {
          method: "POST", redirect: "error", signal: AbortSignal.timeout(10_000),
          // Kept for three days when the device is off.
          headers: { Authorization: `vapid t=${token}, k=${publicKey}`, TTL: "259200", Urgency: "normal", "Content-Length": "0" },
        });
        await res.body?.cancel();
        return res.ok ? "sent" : res.status === 404 || res.status === 410 ? "gone" : "failed";
      } catch {
        return "failed";
      }
    },
  };
}
