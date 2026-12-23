// The picture of a reason: its history is a rope over pegs, and the asset hangs from the end of it.
// Alive: the rope holds. Weakened: it frays. Dead: it snaps and the tag falls.
import type { Status } from "../src/reasons/types.ts";
import { calm } from "./motion.ts";

/** One period. `counted` is false for periods from before the reason was written. */
export type Peg = { value: number | undefined; text: string; end: string; met: boolean | undefined; counted: boolean };
export type View = { pegs: Peg[]; limit: number | undefined; limitText: string; status: Status; ticker: string; latest: string; /** Room for this many periods, so that the rope grows to the right when one is added. */ slots?: number };
type Point = { x: number; y: number; px: number; py: number };

const NS = "http://www.w3.org/2000/svg";
const LINKS = 9, GRAVITY = 2400, STEP = 1 / 120, TAG_W = 128, TAG_H = 92;

function make(parent: Element, tag: string, attrs: Record<string, string | number> = {}): SVGElement {
  const node = document.createElementNS(NS, tag);
  for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, String(v));
  parent.append(node);
  return node;
}
const round = (n: number) => Math.round(n * 10) / 10;
const line = (p: { x: number; y: number }[]) => p.map((q, i) => `${i ? "L" : "M"}${round(q.x)} ${round(q.y)}`).join("");

/** A soft line through all points, so the hanging part looks like rope and not like sticks. */
function smooth(p: { x: number; y: number }[]): string {
  if (p.length < 3) return line(p);
  let d = `M${round(p[0]!.x)} ${round(p[0]!.y)}`;
  for (let i = 1; i < p.length - 1; i++) d += `Q${round(p[i]!.x)} ${round(p[i]!.y)} ${round((p[i]!.x + p[i + 1]!.x) / 2)} ${round((p[i]!.y + p[i + 1]!.y) / 2)}`;
  return `${d}L${round(p.at(-1)!.x)} ${round(p.at(-1)!.y)}`;
}

export function makeRope(svg: SVGSVGElement, on: { peg?: (p: Peg | undefined, x: number, y: number) => void; limit?: (value: number) => void } = {}) {
  if (!on.limit) svg.classList.add("fixed");
  const limitLine = make(svg, "line", { class: "limit" });
  const main = make(svg, "path", { class: "cord" });
  const pegLayer = make(svg, "g");
  const upper = make(svg, "path", { class: "cord" }), lower = make(svg, "path", { class: "cord" }), threads = make(svg, "path", { class: "thread" });
  const hook = make(svg, "circle", { class: "hook", r: 6 });
  const tag = make(svg, "g", { class: "hang" });
  make(tag, "path", { class: "tag", d: `M-18 -12H18L${TAG_W / 2} 14V${TAG_H - 12}H${-TAG_W / 2}V14Z` });
  make(tag, "circle", { class: "hole", r: 5 });
  const name = make(tag, "text", { class: "ticker", y: 44, "text-anchor": "middle" }), latest = make(tag, "text", { class: "latest", y: 65, "text-anchor": "middle" });
  const handle = make(svg, "g", { class: "handle" });
  const pill = make(handle, "rect", { height: 30, y: -15, rx: 15 }), pillText = make(handle, "text", { y: 5, x: 14 });
  const grip = make(handle, "path", { class: "grip" });

  let view: View | undefined, W = 0, H = 0, floor = 0, domain: [number, number] = [0, 1];
  let pegs: { x: number; tox: number; y: number; to: number; v: number; node: SVGElement }[] = [];
  let hang: Point[] = [], broken = false, angle = 0, spin = 0, sag = 0, sagV = 0;
  let endX = 0, endTo = 0;
  let limitY = 0, limitV = 0, limitTo = 0;
  let gutter = 104;
  let grabbed: { x: number; y: number } | undefined, pulling = false;
  let frame = 0, before = 0, left = 0, quiet = 0;

  const small = () => W < 640, size = () => (small() ? 0.8 : 1);
  const hookX = () => W - (small() ? (TAG_W * size()) / 2 + 4 : 120);
  const top = 30, bottom = () => H * (small() ? 0.44 : 0.56);
  const yOf = (v: number) => bottom() - ((Math.min(Math.max(v, domain[0]), domain[1]) - domain[0]) / (domain[1] - domain[0])) * (bottom() - top);
  const anchor = () => ({ x: endX, y: pegs.at(-1)?.y ?? H * 0.3 });
  const links = () => (small() ? 46 : Math.max(H * 0.2, 70)) / (LINKS - 1);

  /** One extreme period must not flatten all the others, so the scale stops at a few times the usual size. */
  function setDomain(v: View) {
    const values = v.pegs.flatMap((p) => (p.value === undefined ? [] : [p.value]));
    const limit = v.limit ?? values.at(-1) ?? 0, size = values.map(Math.abs).sort((a, b) => a - b);
    const most = Math.max(4 * (size[Math.floor(size.length / 2)] ?? 1), Math.abs(limit) * 1.3, Math.abs(values.at(-1) ?? 0) * 1.2);
    const all = [...values.map((x) => Math.min(Math.max(x, -most), most)), limit];
    const low = Math.min(...all), high = Math.max(...all), room = (high - low || Math.abs(high) || 1) * 0.14;
    domain = [low - room, high + room];
  }

  function place(first: boolean) {
    if (!view) return;
    const gap = small() ? 34 : 90, x0 = gutter, x1 = hookX() - gap, n = view.pegs.length, slots = view.slots ?? n, grows = view.slots !== undefined;
    const shown = view.pegs;
    const old = pegs;
    pegLayer.replaceChildren();
    pegs = shown.map((p, i) => {
      const tox = slots > 1 ? x0 + ((x1 - x0) * i) / (slots - 1) : x1, to = p.value === undefined ? bottom() : yOf(p.value);
      const was = grows ? old[Math.min(i, old.length - 1)] : old[old.length - n + i];
      const node = make(pegLayer, "circle", { r: p.counted ? 8 : 5, class: `peg ${p.value === undefined ? "none" : p.met === false ? "missed" : "met"}${p.counted ? "" : " past"}` });
      return { x: grows && was && !first && !calm.matches ? was.x : tox, tox, to, v: 0, y: calm.matches || !was ? (calm.matches ? to : first ? top - 20 : to) : was.y, node };
    });
    endTo = (pegs.at(-1)?.tox ?? x1) + gap;
    if (first || calm.matches) endX = endTo;
    limitTo = view.limit === undefined ? -60 : yOf(view.limit);
    if (first || calm.matches) limitY = limitTo;
    floor = H - (TAG_H - 8) * size();
  }

  function restring() {
    const a = anchor(), l = links();
    hang = Array.from({ length: LINKS }, (_, i) => ({ x: a.x + i * 5, y: a.y + i * l * 0.7, px: a.x + i * 5 - 1.2, py: a.y + i * l * 0.7 }));
    angle = -0.3;
    spin = 0;
  }

  function physics(dt: number) {
    const glide = Math.min(dt * 5, 1);
    endX += (endTo - endX) * glide;
    for (const p of pegs) {
      p.x += (p.tox - p.x) * glide;
      p.v += ((p.to - p.y) * 190 - p.v * 20) * dt;
      p.y += p.v * dt;
    }
    sagV += (-sag * 160 - sagV * 9) * dt;
    sag += sagV * dt;
    limitV += ((limitTo - limitY) * (pulling ? 900 : 240) - limitV * (pulling ? 60 : 26)) * dt;
    limitY += limitV * dt;

    const a = anchor(), l = links();
    hang.forEach((p, i) => {
      if (i === 0 && !broken) return;
      const drag = broken && p.y >= H - 8 ? 0.86 : 0.989;
      const vx = (p.x - p.px) * drag, vy = (p.y - p.py) * (broken ? 0.998 : 0.989);
      p.px = p.x;
      p.py = p.y;
      p.x += vx;
      p.y += vy + GRAVITY * dt * dt;
    });
    for (let k = 0; k < 14; k++) {
      if (!broken) Object.assign(hang[0]!, { x: a.x, y: a.y });
      if (grabbed) Object.assign(hang.at(-1)!, grabbed);
      for (let i = 1; i < hang.length; i++) {
        const p = hang[i - 1]!, q = hang[i]!, dx = q.x - p.x, dy = q.y - p.y, d = Math.hypot(dx, dy) || 1, off = (d - l) / d;
        // The tag is heavy, so the rope gives way to it and not the other way round.
        const wp = i === 1 && !broken ? 0 : 0.5, wq = i === hang.length - 1 ? 0.12 : 0.5, sum = wp + wq;
        p.x += (dx * off * wp) / sum;
        p.y += (dy * off * wp) / sum;
        q.x -= (dx * off * wq) / sum;
        q.y -= (dy * off * wq) / sum;
      }
      if (broken) hang.forEach((p, i) => {
        const ground = i === hang.length - 1 ? floor : H - 4;
        if (p.y > ground) {
          p.y = ground;
          if (i === hang.length - 1) p.px = p.x - (p.x - p.px) * 0.6;
        }
        const edge = i === hang.length - 1 ? (TAG_W * size()) / 2 - 8 : 4;
        p.x = Math.min(Math.max(p.x, edge), W - edge);
      });
    }
    const end = hang.at(-1)!, prev = hang.at(-3)!;
    const landed = broken && end.y >= floor - 1;
    const want = landed ? 0.2 : Math.atan2(-(end.x - prev.x), Math.max(end.y - prev.y, 1));
    spin += ((want - angle) * 120 - spin * 15) * dt;
    angle += spin * dt;
  }

  function moving(): number {
    const end = hang.at(-1);
    return Math.max(...pegs.map((p) => Math.abs(p.v) + Math.abs(p.to - p.y)), Math.abs(sagV), Math.abs(endTo - endX), Math.abs(limitTo - limitY), Math.abs(spin) * 20, end ? Math.hypot(end.x - end.px, end.y - end.py) * 60 : 0);
  }

  function draw() {
    if (!view) return;
    const a = anchor(), status = view.status;
    pegs.forEach((p) => {
      p.node.setAttribute("cx", String(round(p.x)));
      p.node.setAttribute("cy", String(round(p.y)));
    });
    let d = "";
    [...pegs, a].forEach((p, i, all) => {
      const q = all[i - 1];
      d += q ? `Q${round((p.x + q.x) / 2)} ${round((p.y + q.y) / 2 + (p.x - q.x) * 0.16 + sag)} ${round(p.x)} ${round(p.y)}` : `M${round(p.x)} ${round(p.y)}`;
    });
    main.setAttribute("d", d);
    hook.setAttribute("cx", String(round(a.x)));
    hook.setAttribute("cy", String(round(a.y)));

    if (status === "WEAKENED" && !broken) {
      const [p, q] = [hang[3]!, hang[5]!], m = hang[4]!;
      upper.setAttribute("d", smooth(hang.slice(0, 4)));
      lower.setAttribute("d", smooth(hang.slice(5)));
      const hair = (c: Point, dx: number, dy: number) => `M${round(c.x)} ${round(c.y)}l${dx} ${dy}`;
      threads.setAttribute("d", `M${round(p.x)} ${round(p.y)}Q${round(m.x - 7)} ${round(m.y)} ${round(q.x)} ${round(q.y)}` + hair(p, 8, 7) + hair(p, 4, 10) + hair(p, -8, 6) + hair(q, 9, -6) + hair(q, 5, -10) + hair(q, -9, -5));
    } else if (broken) {
      upper.setAttribute("d", `M${round(a.x)} ${round(a.y)}q3 10 1 20`);
      threads.setAttribute("d", `M${round(a.x + 1)} ${round(a.y + 19)}l-8 9m8 -9l1 12m-1 -12l8 8`);
      lower.setAttribute("d", smooth(hang));
    } else {
      upper.setAttribute("d", smooth(hang));
      lower.setAttribute("d", "");
      threads.setAttribute("d", "");
    }
    const end = hang.at(-1)!;
    tag.setAttribute("transform", `translate(${round(end.x)} ${round(end.y)}) rotate(${round((angle * 180) / Math.PI)}) scale(${size()})`);
    limitLine.setAttribute("x1", "0");
    limitLine.setAttribute("x2", String(W));
    limitLine.setAttribute("y1", String(round(limitY)));
    limitLine.setAttribute("y2", String(round(limitY)));
    handle.setAttribute("transform", `translate(0 ${round(limitY)})`);
  }

  function loop(now: number) {
    left += Math.min((now - before) / 1000, 0.05);
    before = now;
    while (left >= STEP) {
      physics(STEP);
      left -= STEP;
    }
    draw();
    quiet = moving() < 0.6 && !grabbed && !pulling ? quiet + 1 : 0;
    frame = quiet > 30 ? 0 : requestAnimationFrame(loop);
  }
  /** Runs only while something moves. With reduced motion it jumps to the end. */
  function wake() {
    quiet = 0;
    if (calm.matches) {
      for (let i = 0; i < 1400; i++) physics(STEP);
      return draw();
    }
    if (frame) return;
    before = performance.now();
    frame = requestAnimationFrame(loop);
  }

  function set(next: View) {
    const first = !view || !hang.length, was = view?.status, swapped = view?.ticker !== next.ticker;
    view = next;
    if (!W) return;
    if (!pulling) setDomain(next);
    const plain = small() || !on.limit, wide = next.limitText.length * (small() ? 7.6 : 8.4) + (plain ? 28 : 44);
    gutter = wide + (small() ? 14 : 26);
    place(first);
    svg.dataset["status"] = next.status;
    name.textContent = next.ticker;
    name.setAttribute("font-size", String(next.ticker.length > 5 ? 22 : 29));
    latest.textContent = next.latest;
    pillText.textContent = next.limitText;
    handle.toggleAttribute("hidden", next.limit === undefined);
    pill.setAttribute("width", String(round(wide)));
    pillText.setAttribute("x", small() ? "12" : "14");
    grip.toggleAttribute("hidden", plain);
    grip.setAttribute("d", `M${round(wide - 20)} -3l4 -4l4 4M${round(wide - 20)} 3l4 4l4 -4`);
    const breaks = next.status === "DEAD";
    if (first || (broken && (!breaks || swapped))) restring();
    if (breaks && (!broken || swapped) && !first) hang.forEach((p) => (p.px = p.x - 1.5));
    broken = breaks;
    if (was !== next.status || swapped) sagV += 190;
    if (next.status === "WEAKENED" && was !== "WEAKENED" && hang.length) hang.at(-1)!.py -= 2;
    wake();
  }

  new ResizeObserver(() => {
    const box = svg.getBoundingClientRect();
    if (!box.width || (box.width === W && box.height === H)) return;
    W = box.width;
    H = box.height;
    hang = [];
    if (view) set(view);
  }).observe(svg);

  const spot = (e: PointerEvent) => {
    const box = svg.getBoundingClientRect();
    return { x: e.clientX - box.left, y: e.clientY - box.top };
  };
  tag.addEventListener("pointerdown", (e) => {
    const p = spot(e), end = hang.at(-1)!;
    const dx = end.x - p.x, dy = end.y - p.y;
    tag.setPointerCapture((e).pointerId);
    const move = (m: Event) => {
      const q = spot(m as PointerEvent), a = anchor(), reach = links() * (LINKS - 1) * 1.15;
      let x = q.x + dx, y = q.y + dy;
      const far = Math.hypot(x - a.x, y - a.y);
      if (!broken && far > reach) [x, y] = [a.x + ((x - a.x) * reach) / far, a.y + ((y - a.y) * reach) / far];
      grabbed = { x, y };
      wake();
    };
    const drop = () => {
      grabbed = undefined;
      tag.removeEventListener("pointermove", move);
      wake();
    };
    tag.addEventListener("pointermove", move);
    tag.addEventListener("lostpointercapture", drop, { once: true });
    e.preventDefault();
  });
  if (on.limit) handle.addEventListener("pointerdown", (e) => {
    handle.setPointerCapture((e).pointerId);
    pulling = true;
    svg.classList.add("pulling");
    const move = (m: Event) => {
      const y = Math.min(Math.max(spot(m as PointerEvent).y, top - 10), bottom() + 14);
      on.limit!(domain[0] + ((bottom() - y) / (bottom() - top)) * (domain[1] - domain[0]));
    };
    handle.addEventListener("pointermove", move);
    handle.addEventListener("lostpointercapture", () => {
      pulling = false;
      svg.classList.remove("pulling");
      handle.removeEventListener("pointermove", move);
      if (view) set(view);
    }, { once: true });
    e.preventDefault();
  });
  const near = (e: PointerEvent) => {
    if (!view || grabbed || pulling) return on.peg!(undefined, 0, 0);
    const p = spot(e);
    let best = -1, gap = 40;
    pegs.forEach((q, i) => {
      const d = Math.abs(q.x - p.x);
      if (d < gap && p.y < bottom() + 30) [best, gap] = [i, d];
    });
    pegs.forEach((q, i) => q.node.classList.toggle("on", i === best));
    const q = pegs[best];
    on.peg!(q && view.pegs[best], q?.x ?? 0, q?.y ?? 0);
  };
  const made = { set, /** Where the tag hangs now, as a place on the page. */ tagBox: () => tag.getBoundingClientRect() };
  if (!on.peg) return made;
  svg.addEventListener("pointermove", near);
  svg.addEventListener("pointerdown", near);
  svg.addEventListener("pointerleave", () => {
    pegs.forEach((q) => q.node.classList.remove("on"));
    on.peg!(undefined, 0, 0);
  });
  return made;
}
