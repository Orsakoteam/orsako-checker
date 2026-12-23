// "Connect wallet" in the app. It is only needed to rent a GPU or to use $ORS; checking a reason never needs it.
// Wallets announce themselves to the page (EIP-6963), so no outside script and no other company is involved.
// The app asks a wallet for its address, a plain payment or a signed text. It never asks for an approval to spend.
import { button, el, toast } from "./motion.ts";

type Wallet = { request: (r: { method: string; params?: unknown[] }) => Promise<unknown>; on?: (event: string, run: (value: never) => void) => void };
type Found = { id: string; name: string; icon: string; wallet: Wallet };
type Open = { found: Found; address: string };
const STORE = "orsako.wallet.v1", CHAIN = "0x1237";
/** Shown when they are not in this browser yet. `id` is how each one announces itself. */
const POPULAR = [
  { id: "io.metamask", name: "MetaMask", icon: "metamask", get: "https://metamask.io/download", phone: "https://metamask.app.link/dapp/app.orsako.com" },
  { id: "io.rabby", name: "Rabby", icon: "rabby", get: "https://rabby.io/" },
  { id: "com.okex.wallet", name: "OKX Wallet", icon: "okx", get: "https://web3.okx.com/download" },
  { id: "com.coinbase.wallet", name: "Coinbase Wallet", icon: "coinbase", get: "https://www.coinbase.com/wallet/downloads" },
  { id: "com.trustwallet.app", name: "Trust Wallet", icon: "trust", get: "https://trustwallet.com/download" },
  { id: "me.rainbow", name: "Rainbow", icon: "rainbow", get: "https://rainbow.me/download" },
  { id: "io.zerion.wallet", name: "Zerion", icon: "zerion", get: "https://zerion.io/download" },
];

const found = new Map<string, Found>();
let open: Open | undefined, waiting: { done: (o: Open) => void; stop: (e: unknown) => void } | undefined, token: string | undefined;
const listening = new Set<string>();
const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
const short = (a: string) => `${a.slice(0, 6)}…${a.slice(-4)}`;
export const walletError = (e: unknown) => {
  const { code, message } = e as { code?: number; message?: string };
  if (code === 4100) return "Your wallet does not allow this address here. Disconnect, connect it again and try once more.";
  if (code === -32002) return "Your wallet is already waiting for your answer. Click its icon at the top right of your browser.";
  return code === 4001 ? "You cancelled. Nothing was sent." : (message ?? "That did not work. Try again.");
};

/** Newer wallets open no window by themselves. The request waits behind their icon, so the page has to say where to look. */
const whereToLook = (name: string) => (matchMedia("(pointer: coarse)").matches ? `Open ${name} and approve it there.` : `No window? Click the ${name} icon at the top right of your browser. It can be behind the puzzle piece.`);
async function asking(wallet: Wallet, request: { method: string; params?: unknown[] }): Promise<unknown> {
  const hint = setTimeout(() => toast(`Waiting for your wallet. ${whereToLook(open?.found.name ?? "wallet")}`), 2_500);
  try {
    return await wallet.request(request);
  } finally {
    clearTimeout(hint);
  }
}

function remember(id: string | undefined) {
  try {
    if (id) localStorage.setItem(STORE, id);
    else localStorage.removeItem(STORE);
  } catch {
    // Storage is blocked: the visitor connects again next time.
  }
}
function remembered(): string | null {
  try {
    return localStorage.getItem(STORE);
  } catch {
    return null;
  }
}

function set(next: Open | undefined) {
  open = next;
  for (const b of document.querySelectorAll<HTMLElement>("[data-wallet]")) {
    b.querySelector("span")!.textContent = next ? short(next.address) : "Connect wallet";
    b.setAttribute("aria-label", next ? `Your wallet ${short(next.address)}` : "Connect wallet");
    b.toggleAttribute("data-on", next !== undefined);
  }
  const box = $<HTMLDialogElement>("wallet-box"), w = waiting;
  if (next && w) {
    // Someone is waiting to pay. The wallet may also have connected again by itself.
    waiting = undefined;
    box.close();
    w.done(next);
  } else if (box.open) draw();
}

/** Old wallets do not announce themselves, but put themselves on the page. */
function all(): Found[] {
  const old = (window as unknown as { ethereum?: Wallet }).ethereum;
  if (found.size || !old) return [...found.values()];
  return [{ id: "browser", name: "Browser wallet", icon: "", wallet: old }];
}

async function connect(f: Found, quiet = false): Promise<void> {
  const [address] = (await f.wallet.request({ method: quiet ? "eth_accounts" : "eth_requestAccounts" })) as string[];
  if (!address) {
    if (quiet) return;
    throw new Error("Your wallet shared no address. Unlock it and try again.");
  }
  if (!listening.has(f.id)) {
    listening.add(f.id);
    f.wallet.on?.("accountsChanged", ((a: string[]) => open?.found.id === f.id && set(a[0] ? { found: f, address: a[0] } : undefined)));
    f.wallet.on?.("chainChanged", (() => open?.found.id === f.id && set(open)));
  }
  remember(f.id);
  set({ found: f, address });
}

const amount = (hex: unknown) => {
  const n = Number(BigInt(typeof hex === "string" && hex.length > 2 ? hex : "0x0")) / 1e18;
  return n === 0 ? "0" : n < 0.0001 ? "under 0.0001" : n.toLocaleString("en", { maximumFractionDigits: n < 1 ? 4 : 2 });
};
/** Reads the balances through the wallet itself. */
async function balances(o: Open, list: HTMLElement) {
  const ask = o.found.wallet.request.bind(o.found.wallet);
  if ((await ask({ method: "eth_chainId" })) !== CHAIN) {
    const go = button("Switch to Robinhood Chain", "quiet", () => void useOurChain(o.found.wallet).then(() => open === o && draw(), (e: unknown) => toast(walletError(e))));
    return void list.replaceChildren(el("p", { text: "Your wallet is on another network." }), go);
  }
  const row = (name: string, value: string) => el("p", {}, [el("span", { text: name }), el("b", { text: value })]);
  const eth = await ask({ method: "eth_getBalance", params: [o.address, "latest"] });
  const ors = token && (await ask({ method: "eth_call", params: [{ to: token, data: `0x70a08231${o.address.slice(2).toLowerCase().padStart(64, "0")}` }, "latest"] }));
  list.replaceChildren(row("ETH", amount(eth)), ...(token ? [row("$ORS", amount(ors))] : []));
}

function draw() {
  const body = $("wallet-body"), title = $("wallet-title");
  if (open) {
    const o = open, list = el("div", { className: "balances" }, [el("p", { className: "fine", text: "Reading your balance" })]);
    title.textContent = "Your wallet";
    body.replaceChildren(
      el("p", { className: "who" }, [el("b", { text: o.found.name }), el("code", { text: o.address })]), list,
      el("div", { className: "actions" }, [
        button("Copy address", "quiet", () => void navigator.clipboard.writeText(o.address).then(() => toast("Address copied."), () => toast("Your browser did not allow copying."))),
        button("Disconnect", "text", () => {
          remember(undefined);
          set(undefined);
          $<HTMLDialogElement>("wallet-box").close();
          // Newer wallets also forget the permission. Older ones do not know this request.
          void o.found.wallet.request({ method: "wallet_revokePermissions", params: [{ eth_accounts: {} }] }).catch(() => {});
        }),
      ]),
    );
    void balances(o, list).catch(() => list.replaceChildren(el("p", { className: "fine", text: "Your balance did not load. Your wallet still works." })));
    return;
  }
  title.textContent = "Connect wallet";
  const list = all();
  const rows = list.map((f) => {
    const b = button("", "wallet-row", async () => {
      b.disabled = true;
      body.querySelector(".wallet-wait")?.remove();
      const wait = el("p", { className: "wallet-wait" }, [el("b", { text: `Approve the connection in ${f.name}.` }), document.createTextNode(` ${whereToLook(f.name)}`)]);
      wait.setAttribute("role", "status");
      b.after(wait);
      try {
        await connect(f);
        $<HTMLDialogElement>("wallet-box").close();
      } catch (e) {
        wait.textContent = walletError(e);
      }
      b.disabled = false;
    });
    const icon = el("img");
    icon.alt = "";
    // A wallet names its own picture. Only one that is already here is shown, so nothing is loaded from elsewhere.
    if (/^data:image\//.test(f.icon)) icon.src = f.icon;
    b.append(...(icon.src ? [icon] : []), el("b", { text: f.name }));
    return b;
  });
  const phone = matchMedia("(pointer: coarse)").matches, others = POPULAR.filter((w) => !found.has(w.id)).map((w) => {
    const a = el("a", { className: "wallet-other" }), icon = el("img");
    a.href = (phone && w.phone) || w.get;
    a.target = "_blank";
    a.rel = "noopener noreferrer";
    icon.src = `/wallets/${w.icon}.svg`;
    icon.alt = "";
    a.append(icon, el("b", { text: w.name }), el("span", { text: phone && w.phone ? "Open" : "Get" }));
    return a;
  });
  body.replaceChildren(
    ...(rows.length ? [el("h3", { text: "Installed" }), ...rows] : []),
    ...(others.length ? [
      el("h3", { text: rows.length ? "More wallets" : "Popular" }),
      ...(rows.length ? [] : [el("p", { className: "fine", text: phone ? "On a phone, open app.orsako.com in the browser inside your wallet app." : "No wallet was found in this browser. Install one of these, then load this page again." })]),
      el("div", { className: "wallet-others" }, others),
      ...(rows.length ? [el("p", { className: "fine", text: "Any other wallet for Ethereum networks works too. It shows up here when it is installed." })] : []),
    ] : []),
    el("p", { className: "fine", text: "Checking a reason needs no wallet. We see your address, and we never ask for your seed phrase or for permission to spend your tokens." }),
  );
}

export function setUpWallet(address: string | undefined) {
  token = address;
  const box = $<HTMLDialogElement>("wallet-box");
  for (const b of document.querySelectorAll("[data-wallet]")) b.addEventListener("click", () => {
    draw();
    box.showModal();
  });
  $("wallet-close").addEventListener("click", () => box.close());
  box.addEventListener("click", (e) => e.target === box && box.close());
  box.addEventListener("close", () => {
    waiting?.stop({ code: 4001 });
    waiting = undefined;
  });
  addEventListener("eip6963:announceProvider", ((e: CustomEvent<{ info: { rdns: string; name: string; icon: string }; provider: Wallet }>) => {
    const { info, provider } = e.detail;
    if (found.has(info.rdns)) return;
    const f = { id: info.rdns, name: info.name.slice(0, 40), icon: info.icon, wallet: provider };
    found.set(f.id, f);
    // Asks nothing: a wallet that is not connected any more answers with an empty list.
    if (!open && remembered() === f.id) void connect(f, true).catch(() => {});
    if (box.open && !open) draw();
  }) as EventListener);
  dispatchEvent(new Event("eip6963:requestProvider"));
  if (!found.size && remembered() === "browser" && all()[0]) void connect(all()[0]!, true).catch(() => {});
}

/** The connected wallet. When there is none, the visitor chooses one first. */
export async function openWallet(): Promise<{ wallet: Wallet; from: string }> {
  const o = open ?? (await new Promise<Open>((done, stop) => {
    waiting = { done, stop };
    draw();
    $<HTMLDialogElement>("wallet-box").showModal();
  }));
  return { wallet: o.found.wallet, from: o.address };
}

/**
 * Asks the visitor to sign or send. MetaMask allows an address only on the networks it knew when the site connected,
 * so right after Robinhood Chain is added it answers 4100. Asking for the address again puts that right.
 */
export async function approve(wallet: Wallet, request: { method: string; params: unknown[] }): Promise<string> {
  try {
    return (await asking(wallet, request)) as string;
  } catch (e) {
    if ((e as { code?: number }).code !== 4100) throw e;
  }
  await asking(wallet, { method: "wallet_requestPermissions", params: [{ eth_accounts: {} }] });
  return (await asking(wallet, request)) as string;
}

export async function useOurChain(wallet: Wallet): Promise<void> {
  if ((await wallet.request({ method: "eth_chainId" })) === CHAIN) return;
  try {
    await asking(wallet, { method: "wallet_switchEthereumChain", params: [{ chainId: CHAIN }] });
  } catch (e) {
    if ((e as { code?: number }).code === 4001) throw e;
    await asking(wallet, { method: "wallet_addEthereumChain", params: [{ chainId: CHAIN, chainName: "Robinhood Chain", nativeCurrency: { name: "Ether", symbol: "ETH", decimals: 18 }, rpcUrls: ["https://rpc.mainnet.chain.robinhood.com"], blockExplorerUrls: ["https://robinhoodchain.blockscout.com"] }] });
  }
  if ((await wallet.request({ method: "eth_chainId" })) !== CHAIN) throw new Error("Your wallet is not on Robinhood Chain. Switch to it and try again.");
}
