import { readFileSync, statSync } from "node:fs";
import { createServer, request } from "node:http";

// Local preview only. Serves only files in dist/, passes /api/ to npm run chat, and logs nothing.
const TYPES: Record<string, string> = { html: "text/html; charset=utf-8", css: "text/css", js: "text/javascript", json: "application/json", woff2: "font/woff2" };
const dist = new URL("../dist/", import.meta.url);

const port = Number(process.env["PORT"] ?? 4173);
createServer((req, res) => {
  if (req.url?.startsWith("/api/")) {
    const up = request({ host: "127.0.0.1", port: process.env["CHAT_PORT"] ?? 8787, path: req.url, method: req.method, headers: req.headers }, (r) => {
      res.writeHead(r.statusCode ?? 502, r.headers);
      r.pipe(res);
    });
    up.on("error", () => res.writeHead(502).end());
    return void req.pipe(up);
  }
  // URL removes every "..", so nothing outside dist/ can be reached.
  const path = new URL(req.url ?? "/", "http://x").pathname.slice(1).replace(/\/$/, "");
  const file = [path, `${path && `${path}/`}index.html`].map((p) => new URL(`./${p}`, dist)).find((u) => u.href.startsWith(dist.href) && statSync(u, { throwIfNoEntry: false })?.isFile());
  if (!file) return void res.writeHead(404).end();
  res.writeHead(200, { "Content-Type": TYPES[file.pathname.split(".").at(-1)!] ?? "text/plain", "Cache-Control": "no-cache" });
  res.end(readFileSync(file));
}).listen(port, "127.0.0.1", () => console.log(`http://127.0.0.1:${port}`));
