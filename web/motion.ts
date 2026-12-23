// Small pieces of interface and their motion. No library, so nothing on the page comes from anyone else.
export const calm = matchMedia("(prefers-reduced-motion: reduce)");
export const OUT = "cubic-bezier(0.22, 1, 0.36, 1)", POP = "cubic-bezier(0.34, 1.4, 0.64, 1)";

/** Every text goes through textContent, so nothing a user or an AI writes can become markup. */
export function el<K extends keyof HTMLElementTagNameMap>(tag: K, props: { text?: string; className?: string } = {}, children: Node[] = []): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  if (props.text !== undefined) node.textContent = props.text;
  if (props.className) node.className = props.className;
  node.append(...children);
  return node;
}

export function play(node: Element, frames: Keyframe[], options: KeyframeAnimationOptions): Animation | undefined {
  return calm.matches ? undefined : node.animate(frames, { easing: OUT, fill: "backwards", ...options });
}

/** Changes a list, then moves what stayed from its old place to its new one. */
export function flip(list: HTMLElement, change: () => void) {
  const was = new Map([...list.children].map((c) => [c, c.getBoundingClientRect()] as const));
  change();
  let late = 0;
  for (const c of list.children) {
    const a = was.get(c), b = c.getBoundingClientRect();
    if (!b.width) continue;
    if (a?.width) {
      if (a.left !== b.left || a.top !== b.top) play(c, [{ transform: `translate(${a.left - b.left}px, ${a.top - b.top}px)` }, { transform: "none" }], { duration: 420 });
    } else play(c, [{ opacity: 0, transform: "scale(0.94)" }, { opacity: 1, transform: "none" }], { duration: 260, delay: Math.min(late++ * 18, 160) });
  }
}

/** Slides and stretches a marker under the chosen item: the front edge leaves first and the back edge catches up. */
export function moveMarker(marker: HTMLElement, to: HTMLElement | undefined) {
  if (!to || !to.offsetWidth) return void (marker.hidden = true);
  const box = (e: HTMLElement) => ({ x: e.offsetLeft, y: e.offsetTop, w: e.offsetWidth, h: e.offsetHeight });
  const a = marker.hidden || !marker.style.width ? undefined : box(marker), b = box(to);
  const css = (r: typeof b) => ({ left: `${r.x}px`, top: `${r.y}px`, width: `${r.w}px`, height: `${r.h}px` });
  marker.hidden = false;
  Object.assign(marker.style, css(b));
  if (!a || (a.x === b.x && a.y === b.y)) return;
  const x = Math.min(a.x, b.x), y = Math.min(a.y, b.y);
  play(marker, [css(a), { ...css({ x, y, w: Math.max(a.x + a.w, b.x + b.w) - x, h: Math.max(a.y + a.h, b.y + b.h) - y }), offset: 0.45 }, css(b)], { duration: 380 });
}

export function button(text: string, className: string, run: () => void): HTMLButtonElement {
  const b = el("button", { text, className });
  b.type = "button";
  b.addEventListener("click", run);
  return b;
}

export type Choice = { value: string; text: string; group?: string; off?: string };
/** A menu that opens from its button. Arrow keys, Home, End, Escape and typing a letter work. */
export function menu(button: HTMLElement, choices: () => Choice[], current: () => string, pick: (value: string) => void) {
  let open: HTMLElement | undefined;
  function close(back = true) {
    if (!open) return;
    const gone = open;
    open = undefined;
    button.setAttribute("aria-expanded", "false");
    document.removeEventListener("pointerdown", away, true);
    removeEventListener("resize", shut);
    const a = play(gone, [{ opacity: 1 }, { opacity: 0, transform: "scale(0.97)" }], { duration: 110 });
    if (a) a.onfinish = () => gone.remove();
    else gone.remove();
    gone.inert = true;
    if (back) button.focus({ preventScroll: true });
  }
  const shut = () => close(false);
  const away = (e: Event) => {
    if (!open?.contains(e.target as Node) && !button.contains(e.target as Node)) close(false);
  };
  button.setAttribute("aria-expanded", "false");
  button.addEventListener("click", () => {
    if (open) return close();
    const box = el("div", { className: "menu" });
    box.setAttribute("role", "menu");
    let group = "";
    for (const c of choices()) {
      if (c.group && c.group !== group) box.append(el("p", { text: (group = c.group) }));
      const item = el("button", { text: c.text });
      item.type = "button";
      item.setAttribute("role", "menuitemradio");
      item.setAttribute("aria-checked", String(c.value === current()));
      item.disabled = c.off !== undefined;
      if (c.off) item.append(el("small", { text: c.off }));
      item.addEventListener("click", () => {
        close();
        pick(c.value);
      });
      box.append(item);
    }
    const items = [...box.querySelectorAll<HTMLButtonElement>("button:enabled")];
    box.addEventListener("keydown", (e) => {
      const i = items.indexOf(document.activeElement as HTMLButtonElement);
      const go = { ArrowDown: i + 1, ArrowUp: i - 1, Home: 0, End: items.length - 1 }[e.key];
      if (e.key === "Escape" || e.key === "Tab") close();
      else if (go !== undefined && items.length) items.at(go % items.length)!.focus();
      else if (e.key.length === 1) items.find((x) => x.textContent.toLowerCase().startsWith(e.key.toLowerCase()))?.focus();
      else return;
      if (e.key !== "Tab") e.preventDefault();
    });
    document.body.append(box);
    const at = button.getBoundingClientRect(), wide = document.documentElement.clientWidth;
    const up = at.bottom + box.offsetHeight + 12 > innerHeight && at.top > box.offsetHeight + 12;
    box.style.left = `${Math.max(8, Math.min(at.left, wide - box.offsetWidth - 8)) + scrollX}px`;
    box.style.top = `${(up ? at.top - box.offsetHeight - 8 : at.bottom + 8) + scrollY}px`;
    box.style.transformOrigin = up ? "20px 100%" : "20px 0";
    play(box, [{ opacity: 0, transform: "scale(0.9)" }, { opacity: 1, transform: "none" }], { duration: 220 });
    items.forEach((x, i) => play(x, [{ opacity: 0, transform: `translateY(${up ? 6 : -6}px)` }, { opacity: 1, transform: "none" }], { duration: 200, delay: Math.min(i * 18, 140) }));
    open = box;
    button.setAttribute("aria-expanded", "true");
    (items.find((x) => x.getAttribute("aria-checked") === "true") ?? items[0])?.focus({ preventScroll: true });
    document.addEventListener("pointerdown", away, true);
    addEventListener("resize", shut);
  });
}

/** A message that leaves by itself. It stays while the pointer or the keyboard is on it. */
export function toast(text: string, action?: { text: string; run: () => void }) {
  const box = el("div", { className: "toast" }, [el("span", { text })]);
  const leave = () => {
    const a = play(box, [{ opacity: 1 }, { opacity: 0, transform: "translateY(12px)" }], { duration: 180 });
    if (a) a.onfinish = () => box.remove();
    else box.remove();
  };
  if (action) {
    const b = el("button", { text: action.text });
    b.type = "button";
    b.addEventListener("click", () => {
      action.run();
      leave();
    });
    box.append(b);
  }
  const all = document.getElementById("toasts")!;
  while (all.children.length > 2) all.firstElementChild!.remove();
  flip(all, () => all.append(box));
  let timer = setTimeout(leave, 6000);
  for (const on of ["pointerenter", "focusin"]) box.addEventListener(on, () => clearTimeout(timer));
  for (const off of ["pointerleave", "focusout"]) box.addEventListener(off, () => (timer = setTimeout(leave, 3000)));
}

/** Adds a button that copies the text next to it. Its icon turns into a tick. */
export function copyable(box: HTMLElement) {
  const source = box.querySelector("code, pre")!;
  const b = el("button", { className: "copy-button" });
  b.type = "button";
  b.setAttribute("aria-label", "Copy");
  b.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><path class="sheets" d="M9 9h11v11H9zM5 15H4V4h11v1"/><path class="tick" d="m5 12.5 4.5 4.5L19 7.5"/></svg>';
  let timer = 0;
  b.addEventListener("click", async () => {
    try {
      await navigator.clipboard.writeText(source.textContent.trim());
      b.classList.add("done");
      b.setAttribute("aria-label", "Copied");
      clearTimeout(timer);
      timer = window.setTimeout(() => {
        b.classList.remove("done");
        b.setAttribute("aria-label", "Copy");
      }, 1800);
    } catch {
      getSelection()!.selectAllChildren(source);
      toast("Your browser blocked copying. The text is selected, so copy it yourself.");
    }
  });
  box.append(b);
}

/** One choice out of a few, shown as a row of chips that can scroll. */
export function chips(box: HTMLElement, items: [string, string][], pick: (value: string) => void) {
  const all = items.map(([value, text]) => button(text, "chip", () => choose(value)));
  function choose(value: string) {
    all.forEach((b, i) => b.setAttribute("aria-pressed", String(items[i]![0] === value)));
    const b = all[items.findIndex(([v]) => v === value)]!;
    box.scrollTo({ left: b.offsetLeft - (box.clientWidth - b.offsetWidth) / 2, behavior: calm.matches ? "auto" : "smooth" });
    pick(value);
  }
  box.append(...all);
  choose(items[0]![0]);
}

/** Runs when the element first comes into view. */
export function once(node: Element, run: () => void, threshold = 0.35) {
  const seen = new IntersectionObserver((entries) => {
    if (!entries.some((e) => e.isIntersecting)) return;
    seen.disconnect();
    run();
  }, { threshold });
  seen.observe(node);
}
